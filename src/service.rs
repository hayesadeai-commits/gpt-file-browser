//! Authenticated service calls inside the existing ChatGPT WebView.
//!
//! The in-process DevTools interface awaits browser promises and returns JSON.
//! It does not expose a remote debugging port. Authorization remains in memory;
//! callers must supply only app-generated scripts and validated service URLs.

use crate::{AppEvent, inventory::PageTask};
use tao::event_loop::EventLoopProxy;
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::{HSTRING, w};
use wry::WebViewExtWindows;

// Session material stays in memory and is only sent back to chatgpt.com.
#[derive(Clone)]
/// Captured request context. Do not derive Debug/Serialize or write it to reports.
pub struct Session {
    pub url: String,
    pub authorization: String,
    pub account: Option<String>,
}

/// Recognize authenticated Library listing traffic independently of the UI's
/// choice of listing route. Current ChatGPT uses POST /library; older pages used
/// GET /library/nodes. Both carry the same session headers. Never learn credentials
/// from unrelated routes or hosts, and never inherit a POST search/filter body.
pub fn observed_listing_context(method: &str, raw: &str) -> Option<String> {
    let url = url::Url::parse(raw).ok()?;
    if url.origin().ascii_serialization() != "https://chatgpt.com" {
        return None;
    }
    match (method, url.path()) {
        ("GET", "/backend-api/files/library/nodes") | ("POST", "/backend-api/files/library") => {
            Some("https://chatgpt.com/backend-api/files/library/nodes".into())
        }
        _ => None,
    }
}

impl Session {
    /// Rebuild a native listing URL for a complete scan.
    /// Remove search/type/provider and paging filters inherited from the browser UI,
    /// then append this task's parent and cursor using URL encoding.
    /// `limit` requests a larger page than the service default; `None` omits it.
    pub fn page_url(&self, task: &PageTask, limit: Option<u32>) -> Result<String, String> {
        let mut u = url::Url::parse(&self.url).map_err(|_| "Invalid service URL")?;
        if u.origin().ascii_serialization() != "https://chatgpt.com"
            || u.path() != "/backend-api/files/library/nodes"
        {
            return Err("Unexpected service endpoint".into());
        }
        // The browser can introduce new filters. Build every query from scratch.
        u.set_query(None);
        u.set_fragment(None);
        {
            let mut q = u.query_pairs_mut();
            q.append_pair("include_hidden_files", "true");
            q.append_pair(
                "include_files",
                if task.scope == crate::inventory::ListingScope::Folders {
                    "false"
                } else {
                    "true"
                },
            );
            q.append_pair("include_provider_roots", "false");
            q.append_pair("include_onedrive", "false");
            if let Some(p) = &task.parent {
                q.append_pair("parent_directory_id", p);
            }
            if let Some(c) = &task.cursor {
                q.append_pair("cursor", c);
            }
            if let Some(n) = limit {
                q.append_pair("limit", &n.to_string());
            }
        }
        Ok(u.into())
    }
}

/// Take the awaited JavaScript value out of a `Runtime.evaluate` reply without copying it.
/// Protocol failures and JavaScript exceptions become errors, never successful data.
fn evaluated(
    result: windows::core::Result<()>,
    output: String,
    failure: &str,
) -> Result<serde_json::Value, String> {
    result.map_err(|_| "Browser connection failed".to_string())?;
    let mut reply: serde_json::Value =
        serde_json::from_str(&output).map_err(|_| "Invalid browser response")?;
    if reply.get("exceptionDetails").is_some() {
        return Err(failure.into());
    }
    reply
        .pointer_mut("/result/value")
        .map(serde_json::Value::take)
        .ok_or_else(|| "Missing service response".into())
}

/// Fetch only approved listing/usage endpoints and post a tagged result.
/// `request` identifies the individual call, so several listing pages can be
/// outstanding at once and replies to abandoned requests stay inert.
///
/// The browser script times out each attempt, rejects oversized text before JSON
/// parsing, and retries only throttling/gateway statuses (a GET listing is safe to
/// repeat). With `slim`, listing items are reduced to `ROW_FIELDS` before they cross
/// the bridge; the `items`/`cursor` shape is preserved so validation still applies.
pub fn get(
    view: &wry::WebView,
    session: &Session,
    url: &str,
    slim: bool,
    request: u64,
    proxy: EventLoopProxy<AppEvent>,
) -> Result<(), String> {
    read(view, session, url, None, slim, Reply::Scan(request), proxy)
}

/// The global POST file listing and folder-only GET traversal share the same
/// bounded read transport. The POST body is fixed, with no inherited UI filters.
pub fn list_page(
    view: &wry::WebView,
    session: &Session,
    task: &PageTask,
    limit: Option<u32>,
    request: u64,
    proxy: EventLoopProxy<AppEvent>,
) -> Result<(), String> {
    if task.scope == crate::inventory::ListingScope::Files {
        let body = serde_json::json!({"limit":50,"cursor":task.cursor,"include_hidden_files":true,"trashed_only":false});
        read(
            view,
            session,
            "https://chatgpt.com/backend-api/files/library",
            Some(body),
            true,
            Reply::Scan(request),
            proxy,
        )
    } else {
        let url = session.page_url(task, limit)?;
        read(view, session, &url, None, true, Reply::Scan(request), proxy)
    }
}

enum Reply {
    Scan(u64),
    Trash(u64),
}

fn read(
    view: &wry::WebView,
    session: &Session,
    url: &str,
    body: Option<serde_json::Value>,
    slim: bool,
    reply: Reply,
    proxy: EventLoopProxy<AppEvent>,
) -> Result<(), String> {
    if !view
        .url()
        .map_err(|_| "Browser unavailable")?
        .starts_with("https://chatgpt.com/")
    {
        return Err("Open ChatGPT and sign in before scanning.".into());
    }
    let u = url::Url::parse(url).map_err(|_| "Invalid URL")?;
    if u.origin().ascii_serialization() != "https://chatgpt.com"
        || ![
            "/backend-api/files/library/nodes",
            "/backend-api/files/library/storage/usage",
            "/backend-api/files/library",
        ]
        .contains(&u.path())
        || (body.is_some() != (u.path() == "/backend-api/files/library"))
    {
        return Err("Request outside the Library scope".into());
    }
    let fields = slim.then_some(crate::inventory::ROW_FIELDS);
    let args = serde_json::json!({"url":url,"authorization":session.authorization,"account":session.account,"fields":fields,"body":body});
    let script = include_str!("listing.js")
        .replacen("__READ_JSON__", include_str!("read_json.js"), 1)
        .replacen("__ARGS__", &args.to_string(), 1);
    evaluate_json(view, script, move |result| {
        let _ = proxy.send_event(match reply {
            Reply::Scan(request) => AppEvent::ApiResult(request, result),
            Reply::Trash(generation) => AppEvent::TrashResult(generation, result),
        });
    })
}

/// Evaluate an app-owned async script and invoke done with its JSON return value.
/// Protocol failures and JavaScript exceptions become errors, never successful data.
pub fn evaluate_json(
    view: &wry::WebView,
    script: String,
    done: impl FnOnce(Result<serde_json::Value, String>) + 'static,
) -> Result<(), String> {
    let params = serde_json::json!({"expression":script,"awaitPromise":true,"returnByValue":true});
    let callback =
        CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, output| {
            done(evaluated(
                result,
                output,
                "Request failed or timed out; refresh before retrying.",
            ));
            Ok(())
        }));
    // SAFETY: the WebView COM interface is used on its owning UI thread; the generated
    // completion handler owns its captured callback state for asynchronous completion.
    unsafe {
        view.webview().CallDevToolsProtocolMethod(
            w!("Runtime.evaluate"),
            &HSTRING::from(params.to_string()),
            &callback,
        )
    }
    .map_err(|_| "Could not start browser request".into())
}

/// Developer-only read-only comparison. Results contain aggregates, never file/session data.
pub fn compare_listings(
    view: &wry::WebView,
    session: &Session,
    proxy: EventLoopProxy<AppEvent>,
) -> Result<(), String> {
    let url = session.page_url(
        &PageTask {
            scope: crate::inventory::ListingScope::Nodes,
            parent: None,
            cursor: None,
        },
        None,
    )?;
    let args = serde_json::json!({"url":url,"authorization":session.authorization,"account":session.account});
    let script = include_str!("listing_probe.js")
        .replacen("__READ_JSON__", include_str!("read_json.js"), 1)
        .replacen("__PROBE_ARGS__", &args.to_string(), 1);
    evaluate_json(view, script, move |result| {
        let _ = proxy.send_event(AppEvent::ListingComparison(result));
    })
}

/// Read one 50-item Trash page. POST is the service's read-only listing method;
/// this function does not restore or delete anything.
pub fn list_trash(
    view: &wry::WebView,
    session: &Session,
    cursor: Option<&str>,
    generation: u64,
    proxy: EventLoopProxy<AppEvent>,
) -> Result<(), String> {
    let body = serde_json::json!({"limit":50,"cursor":cursor,"trashed_only":true,"include_hidden_files":true});
    read(
        view,
        session,
        "https://chatgpt.com/backend-api/files/library",
        Some(body),
        true,
        Reply::Trash(generation),
        proxy,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fast_folder_discovery_explicitly_excludes_files() {
        let s = Session {
            url:
                "https://chatgpt.com/backend-api/files/library/nodes?include_files=true&q=filtered"
                    .into(),
            authorization: "test".into(),
            account: None,
        };
        let task = PageTask {
            scope: crate::inventory::ListingScope::Folders,
            parent: Some("libdir_example".into()),
            cursor: Some("next".into()),
        };
        let u = url::Url::parse(&s.page_url(&task, None).unwrap()).unwrap();
        let q: std::collections::HashMap<_, _> = u.query_pairs().collect();
        assert_eq!(q["include_files"], "false");
        assert_eq!(q["include_hidden_files"], "true");
        assert!(!q.contains_key("q"));
        assert_eq!(q["parent_directory_id"], "libdir_example");
    }
    #[test]
    fn session_discovery_supports_current_and_legacy_listing_requests() {
        assert_eq!(
            observed_listing_context(
                "POST",
                "https://chatgpt.com/backend-api/files/library?q=private"
            ),
            Some("https://chatgpt.com/backend-api/files/library/nodes".into())
        );
        assert!(
            observed_listing_context(
                "GET",
                "https://chatgpt.com/backend-api/files/library/nodes?cursor=next"
            )
            .is_some()
        );
        for url in [
            "https://evil.test/backend-api/files/library",
            "http://chatgpt.com/backend-api/files/library",
            "https://chatgpt.com:444/backend-api/files/library",
            "https://chatgpt.com/backend-api/files/library/files/example/restore",
        ] {
            assert!(observed_listing_context("POST", url).is_none());
        }
        assert!(
            observed_listing_context("DELETE", "https://chatgpt.com/backend-api/files/library")
                .is_none()
        );
    }
    #[test]
    fn full_scan_cannot_inherit_native_search_or_type_filters() {
        let s=Session{url:"https://chatgpt.com/backend-api/files/library/nodes?entry_surface=spaces&q=secret&categories=image&source=uploaded&include_files=false&include_hidden_files=false&trashed_only=true&unknown_filter=secret".into(),authorization:"not-exported".into(),account:None};
        let url = s
            .page_url(
                &PageTask {
                    scope: crate::inventory::ListingScope::Nodes,
                    parent: None,
                    cursor: Some("a&b=c".into()),
                },
                None,
            )
            .unwrap();
        let parsed = url::Url::parse(&url).unwrap();
        let q: std::collections::HashMap<_, _> = parsed.query_pairs().collect();
        assert!(!q.contains_key("q"));
        assert!(!q.contains_key("categories"));
        assert!(!q.contains_key("source"));
        assert!(!q.contains_key("trashed_only"));
        assert!(!q.contains_key("unknown_filter"));
        assert_eq!(q["include_files"], "true");
        assert_eq!(q["include_hidden_files"], "true");
        assert_eq!(q["cursor"], "a&b=c");
        assert!(!q.contains_key("limit"));
        assert!(!url.contains("not-exported"));
    }
    #[test]
    fn page_size_is_app_controlled_and_never_inherited() {
        let s = Session {
            url: "https://chatgpt.com/backend-api/files/library/nodes?entry_surface=spaces&limit=5"
                .into(),
            authorization: "not-exported".into(),
            account: None,
        };
        let task = PageTask {
            scope: crate::inventory::ListingScope::Nodes,
            parent: Some("libdir_a".into()),
            cursor: None,
        };
        let sized = url::Url::parse(&s.page_url(&task, Some(100)).unwrap()).unwrap();
        let limits: Vec<_> = sized
            .query_pairs()
            .filter(|(k, _)| k == "limit")
            .map(|(_, v)| v.into_owned())
            .collect();
        assert_eq!(limits, ["100"]);
        let default = s.page_url(&task, None).unwrap();
        assert!(!default.contains("limit="));
        assert!(default.contains("parent_directory_id=libdir_a"));
    }
    #[test]
    fn endpoint_context_is_not_reusable_on_another_host() {
        let s = Session {
            url: "https://evil.test/backend-api/files/library/nodes".into(),
            authorization: "private".into(),
            account: None,
        };
        assert!(
            s.page_url(
                &PageTask {
                    scope: crate::inventory::ListingScope::Nodes,
                    parent: None,
                    cursor: None
                },
                None
            )
            .is_err()
        );
    }
}
