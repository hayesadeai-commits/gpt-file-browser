//! Normalized file metadata and complete Library traversal.
//!
//! A scan walks root pages and discovered folders, deduplicating by stable ID.
//! Partial data may be displayed, but completeness is earned only when the task
//! queue is exhausted without invalid responses or pagination-limit violations.

use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet, VecDeque};

/// Hard stop for one scan. Reaching it leaves the inventory visibly incomplete.
pub const MAX_PAGES: usize = 10_000;

/// Listing fields read by `parse_row` and `Inventory::accept`. The browser-side fetch
/// keeps only these keys, so large listing pages cross the script bridge cheaply.
pub const ROW_FIELDS: [&str; 12] = [
    "id",
    "name",
    "file_name",
    "file_size_bytes",
    "updated_at",
    "mime_type",
    "parent_directory_id",
    "directory_id",
    "file_id",
    "access_kind",
    "library_artifact_type",
    "trashed_at",
];

#[derive(Clone, Serialize, Debug)]
/// Shared metadata contract for the Rust coordinator and JavaScript table.
/// This is a snapshot, not permission to mutate: eligibility and live preflight run later.
pub struct FileRow {
    pub id: String,
    pub name: String,
    pub bytes: Option<u64>,
    pub modified: Option<String>,
    pub mime: String,
    pub parent: String,
    pub folder: bool,
    pub file_id: Option<String>,
    pub access: String,
    pub artifact: String,
    /// Local quarantine after an unverified action; never received as remote authority.
    pub action_blocked: bool,
}

/// Separate cursor namespaces for full traversal, folder discovery, and the flat file list.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum ListingScope {
    #[default]
    Nodes,
    Folders,
    Files,
}

#[derive(Clone, Debug)]
/// One root/folder listing request. A missing cursor means its first page.
pub struct PageTask {
    pub scope: ListingScope,
    pub parent: Option<String>,
    pub cursor: Option<String>,
}

#[derive(Default)]
/// Traversal queue, deduplication state, and the current partial/complete snapshot.
pub struct Inventory {
    pub rows: BTreeMap<String, FileRow>,
    pub queue: VecDeque<PageTask>,
    visited: HashSet<(ListingScope, Option<String>, Option<String>)>,
    folders: HashSet<String>,
    /// Tasks handed out by `next` whose responses have not been accepted yet.
    active: usize,
    /// IDs inserted since the last `take_fresh`, for incremental UI updates.
    fresh: Vec<String>,
    pub pages: usize,
    pub complete: bool,
    pub error: Option<String>,
}

impl Inventory {
    /// Each discovered folder has exactly one row. Verified moves only change files.
    pub fn file_count(&self) -> usize {
        self.rows.len() - self.folders.len()
    }

    /// Begin an incomplete scan with a single root request.
    pub fn start() -> Self {
        let mut s = Self::default();
        s.queue.push_back(PageTask {
            scope: crate::inventory::ListingScope::Nodes,
            parent: None,
            cursor: None,
        });
        s
    }
    /// Fast scan: one global file cursor chain plus independent folder-only discovery.
    /// Both tasks participate in active/queue accounting, so neither can finish the scan alone.
    pub fn start_fast() -> Self {
        let mut s = Self::default();
        for scope in [ListingScope::Files, ListingScope::Folders] {
            s.queue.push_back(PageTask {
                scope,
                parent: None,
                cursor: None,
            });
        }
        s
    }
    /// Take one unseen task. Several tasks may be outstanding at once: different
    /// folders are independent, while each cursor chain stays sequential because a
    /// continuation is only queued by the response that names it.
    /// The snapshot is complete only when the queue is empty and nothing is outstanding.
    pub fn next(&mut self) -> Result<Option<PageTask>, String> {
        if self.queue.is_empty() {
            if self.active == 0 {
                self.complete = true;
            }
            return Ok(None);
        }
        if self.pages + self.active >= MAX_PAGES {
            return Err(
                "There are too many files to finish loading in one go. This list is incomplete."
                    .into(),
            );
        }
        let Some(task) = self.queue.pop_front() else {
            return Ok(None);
        };
        if !self
            .visited
            .insert((task.scope, task.parent.clone(), task.cursor.clone()))
        {
            return Err(
                "ChatGPT sent the same part of the list twice. Please refresh and try again."
                    .into(),
            );
        }
        self.active += 1;
        Ok(Some(task))
    }
    /// Rows added or replaced since the previous call, without duplicates.
    pub fn take_fresh(&mut self) -> Vec<&FileRow> {
        let mut ids = std::mem::take(&mut self.fresh);
        ids.sort_unstable();
        ids.dedup();
        ids.iter().filter_map(|id| self.rows.get(id)).collect()
    }
    /// Validate one response, merge owned-Library ID forms, and enqueue more work.
    /// Folder IDs are scheduled once; page cursors are checked again when consumed.
    pub fn accept(&mut self, task: &PageTask, body: &Value) -> Result<(), String> {
        let items = body
            .get("items")
            .and_then(Value::as_array)
            .ok_or("ChatGPT returned an unexpected file list. Please refresh and try again.")?;
        let cursor = page_cursor(body)?;
        for item in items {
            let id = item.get("id").and_then(Value::as_str).ok_or(
                "ChatGPT returned a file we could not identify. Please refresh and try again.",
            )?;
            // These are the actual owned Library ID forms observed in Space. External providers stay out.
            let folder = id.starts_with("libdir_");
            if !folder && !id.starts_with("libfile_") {
                continue;
            }
            if item.get("trashed_at").is_some_and(|v| !v.is_null()) {
                continue;
            }
            if (task.scope == ListingScope::Files && folder)
                || (task.scope == ListingScope::Folders && !folder)
            {
                return Err(
                    "ChatGPT returned the wrong set of files. Trying another way to load them."
                        .into(),
                );
            }
            if task.scope == ListingScope::Files && self.rows.contains_key(id) {
                return Err(
                    "ChatGPT repeated a file in the list. Trying another way to load your files."
                        .into(),
                );
            }
            let row = parse_row(item)?;
            self.rows.insert(id.into(), row);
            self.fresh.push(id.into());
            if folder && self.folders.insert(id.into()) {
                // Finish current-folder pagination first; visit each discovered folder afterward.
                self.queue.push_back(PageTask {
                    scope: task.scope,
                    parent: Some(id.into()),
                    cursor: None,
                });
            }
        }
        if let Some(c) = cursor {
            self.queue.push_front(PageTask {
                scope: task.scope,
                parent: task.parent.clone(),
                cursor: Some(c),
            });
        }
        self.pages += 1;
        self.active = self.active.saturating_sub(1);
        Ok(())
    }
}

// Missing pagination information is never proof that a listing is complete.
/// Require an explicit null or string cursor; an omitted key is a schema error.
pub fn page_cursor(body: &Value) -> Result<Option<String>, String> {
    match body.get("cursor") {
        Some(Value::Null) => Ok(None),
        Some(Value::String(c)) if c.is_empty() => Ok(None),
        Some(Value::String(c)) => Ok(Some(c.clone())),
        _ => Err("ChatGPT did not tell us how to load the rest of the list. Please refresh and try again.".into()),
    }
}

/// Normalize node/listing field names into the UI contract.
/// Missing optional metadata stays unknown; a fresh scan resets action_blocked.
pub fn parse_row(item: &Value) -> Result<FileRow, String> {
    let id = item.get("id").and_then(Value::as_str).ok_or("Missing ID")?;
    let name = item
        .get("name")
        .filter(|v| !v.is_null())
        .or_else(|| item.get("file_name"))
        .and_then(Value::as_str)
        .ok_or("Missing filename")?;
    Ok(FileRow {
        action_blocked: false,
        id: id.into(),
        name: name.into(),
        bytes: item.get("file_size_bytes").and_then(Value::as_u64),
        modified: item
            .get("updated_at")
            .and_then(Value::as_str)
            .map(str::to_owned),
        mime: item
            .get("mime_type")
            .and_then(Value::as_str)
            .unwrap_or("")
            .into(),
        parent: item
            .get("parent_directory_id")
            .filter(|v| !v.is_null())
            .or_else(|| item.get("directory_id"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .into(),
        folder: id.starts_with("libdir_"),
        file_id: item
            .get("file_id")
            .and_then(Value::as_str)
            .map(str::to_owned),
        access: item
            .get("access_kind")
            .and_then(Value::as_str)
            .unwrap_or("")
            .into(),
        artifact: item
            .get("library_artifact_type")
            .and_then(Value::as_str)
            .unwrap_or("")
            .into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn listing_limit_allows_completion_but_not_an_extra_page() {
        let mut inv = Inventory::start();
        inv.pages = MAX_PAGES;
        assert!(inv.next().is_err());
        inv.queue.clear();
        assert!(inv.next().unwrap().is_none());
        assert!(inv.complete);
    }
    #[test]
    fn pagination_requires_an_explicit_end_marker() {
        assert!(page_cursor(&json!({"items":[]})).is_err());
        assert!(page_cursor(&json!({"cursor":false})).is_err());
        assert_eq!(page_cursor(&json!({"cursor":null})).unwrap(), None);
        assert_eq!(
            page_cursor(&json!({"cursor":"next"})).unwrap(),
            Some("next".into())
        );
    }
    #[test]
    fn fast_listing_waits_for_files_and_nested_folders_with_separate_cursors() {
        let mut inv = Inventory::start_fast();
        let files = inv.next().unwrap().unwrap();
        let folders = inv.next().unwrap().unwrap();
        inv.accept(&files,&json!({"items":[{"id":"libfile_a","file_name":"A","directory_id":"libdir_x"}],"cursor":"next"})).unwrap();
        inv.accept(
            &folders,
            &json!({"items":[{"id":"libdir_x","name":"Folder"}],"cursor":"next"}),
        )
        .unwrap();
        let folder_next = inv.next().unwrap().unwrap();
        assert_eq!(folder_next.scope, ListingScope::Folders);
        inv.accept(&folder_next, &json!({"items":[],"cursor":null}))
            .unwrap();
        let file_next = inv.next().unwrap().unwrap();
        assert_eq!(file_next.scope, ListingScope::Files);
        inv.accept(
            &file_next,
            &json!({"items":[{"id":"libfile_b","file_name":"B"}],"cursor":null}),
        )
        .unwrap();
        let child = inv.next().unwrap().unwrap();
        assert_eq!(child.parent.as_deref(), Some("libdir_x"));
        assert!(inv.next().unwrap().is_none());
        assert!(!inv.complete);
        inv.accept(&child, &json!({"items":[],"cursor":null}))
            .unwrap();
        assert!(inv.next().unwrap().is_none());
        assert!(inv.complete);
        assert_eq!(inv.rows.len(), 3);
        assert_eq!(inv.rows["libfile_a"].parent, "libdir_x");
    }
    #[test]
    fn fast_listing_rejects_ignored_scope_and_repeated_files() {
        let mut inv = Inventory::start_fast();
        let files = inv.next().unwrap().unwrap();
        let folders = inv.next().unwrap().unwrap();
        assert!(
            inv.accept(
                &folders,
                &json!({"items":[{"id":"libfile_wrong","name":"Wrong"}],"cursor":null})
            )
            .is_err()
        );
        inv.accept(
            &files,
            &json!({"items":[{"id":"libfile_a","name":"A"}],"cursor":"more"}),
        )
        .unwrap();
        let next = inv.next().unwrap().unwrap();
        assert!(
            inv.accept(
                &next,
                &json!({"items":[{"id":"libfile_a","name":"A"}],"cursor":null})
            )
            .is_err()
        );
        assert!(!inv.complete);
    }
    #[test]
    fn traverses_pages_and_folders_without_duplicate_files() {
        let mut inv = Inventory::start();
        let first = inv.next().unwrap().unwrap();
        inv.accept(&first,&json!({"items":[{"id":"libdir_a","name":"Folder"},{"id":"libfile_a","name":"A","file_size_bytes":100},{"id":"external-gdrive:root","name":"Drive"}],"cursor":"next"})).unwrap();
        let next = inv.next().unwrap().unwrap();
        assert_eq!(next.cursor.as_deref(), Some("next"));
        inv.accept(
            &next,
            &json!({"items":[{"id":"libfile_a","name":"A","file_size_bytes":100}],"cursor":null}),
        )
        .unwrap();
        let folder = inv.next().unwrap().unwrap();
        assert_eq!(folder.parent.as_deref(), Some("libdir_a"));
        inv.accept(
            &folder,
            &json!({"items":[{"id":"libfile_b","name":"B","file_size_bytes":999}],"cursor":null}),
        )
        .unwrap();
        assert!(inv.next().unwrap().is_none());
        assert!(inv.complete);
        assert_eq!(inv.rows.len(), 3);
        assert_eq!(inv.file_count(), 2);
        inv.rows.remove("libfile_a");
        assert_eq!(inv.file_count(), 1);
    }
    #[test]
    fn nullable_aliases_match_browser_preflight() {
        let row = parse_row(&json!({
            "id":"libfile_a", "name":null, "file_name":"A",
            "parent_directory_id":null, "directory_id":"libdir_parent"
        }))
        .unwrap();
        assert_eq!(row.name, "A");
        assert_eq!(row.parent, "libdir_parent");
        assert!(row.bytes.is_none());
    }
    #[test]
    fn folders_overlap_but_completion_waits_for_every_response() {
        let mut inv = Inventory::start();
        let root = inv.next().unwrap().unwrap();
        // Nothing else can start until the root response names more work.
        assert!(inv.next().unwrap().is_none());
        assert!(!inv.complete);
        inv.accept(
            &root,
            &json!({"items":[{"id":"libdir_a","name":"A"},{"id":"libdir_b","name":"B"}],"cursor":"more"}),
        )
        .unwrap();
        // The root continuation and both folders are independent requests.
        let tasks: Vec<_> = std::iter::from_fn(|| inv.next().unwrap()).collect();
        assert_eq!(tasks.len(), 3);
        assert_eq!(tasks[0].cursor.as_deref(), Some("more"));
        assert!(!inv.complete);
        for (n, task) in tasks.iter().enumerate() {
            assert!(inv.next().unwrap().is_none());
            assert!(!inv.complete, "a response is still outstanding");
            inv.accept(
                task,
                &json!({"items":[{"id":format!("libfile_{n}"),"name":"f"}],"cursor":null}),
            )
            .unwrap();
        }
        assert!(inv.next().unwrap().is_none());
        assert!(inv.complete);
        assert_eq!(inv.pages, 4);
    }
    #[test]
    fn outstanding_requests_count_toward_the_page_limit() {
        let mut inv = Inventory::start();
        inv.pages = MAX_PAGES - 1;
        inv.queue.push_back(PageTask {
            scope: crate::inventory::ListingScope::Nodes,
            parent: Some("libdir_x".into()),
            cursor: None,
        });
        assert!(inv.next().unwrap().is_some());
        assert!(inv.next().is_err());
    }
    #[test]
    fn fresh_rows_are_reported_once_for_incremental_updates() {
        let mut inv = Inventory::start();
        let t = inv.next().unwrap().unwrap();
        inv.accept(
            &t,
            &json!({"items":[{"id":"libfile_a","name":"A"},{"id":"libfile_a","name":"A2"},{"id":"libfile_b","name":"B"}],"cursor":null}),
        )
        .unwrap();
        let fresh: Vec<_> = inv.take_fresh().iter().map(|r| r.name.clone()).collect();
        assert_eq!(fresh, ["A2", "B"]);
        assert!(inv.take_fresh().is_empty());
    }
    #[test]
    fn slim_listing_fields_preserve_every_parsed_value() {
        let full = json!({"id":"libfile_a","name":"A.png","file_name":"ignored","file_size_bytes":7,
            "updated_at":"2026-01-02T03:04:05Z","mime_type":"image/png","parent_directory_id":"libdir_p",
            "directory_id":"libdir_other","file_id":"file_1","access_kind":"owned",
            "library_artifact_type":"page","trashed_at":null,"thumbnail":{"url":"x"},"extra":[1,2,3]});
        let slim: serde_json::Map<_, _> = full
            .as_object()
            .unwrap()
            .iter()
            .filter(|(k, _)| ROW_FIELDS.contains(&k.as_str()))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        assert_eq!(slim.len(), ROW_FIELDS.len());
        assert_eq!(
            serde_json::to_value(parse_row(&full).unwrap()).unwrap(),
            serde_json::to_value(parse_row(&Value::Object(slim)).unwrap()).unwrap()
        );
    }
    #[test]
    fn repeated_cursor_and_invalid_pages_never_complete() {
        let mut inv = Inventory::start();
        let t = inv.next().unwrap().unwrap();
        assert!(inv.accept(&t, &json!({"error":"denied"})).is_err());
        assert!(!inv.complete);
        inv.accept(&t, &json!({"items":[],"cursor":"x"})).unwrap();
        let t = inv.next().unwrap().unwrap();
        inv.accept(&t, &json!({"items":[],"cursor":"x"})).unwrap();
        assert!(inv.next().is_err());
        assert!(!inv.complete);
    }
}
