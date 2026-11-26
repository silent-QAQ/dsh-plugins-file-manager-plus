**A complete file manager in the right Sidebar, with archive and database work where the files are.**

1. **Browse** — a lazily loaded tree of the conversation's workspace. Directories expand one level at a time, sizes and kinds are shown per row, and the header stays on the workspace root.
2. **Select** — click, Ctrl/Cmd-click, Shift-range, and left-drag a box across rows. The selection is what every other action works on.
3. **Move and organize** — cut, copy, paste, delete, new folder, and rename, all inside the workspace root.
4. **Compress in place** — turn the selection into a `zip`, `7z`, `tar`, or `tar.gz` archive *inside the workspace*. Nothing is streamed to the browser, so a large archive never costs a download.
5. **Extract** — `zip`, `7z`, `rar`, `tar`, `tar.gz`/`tgz`, and single-file `gz`. Member names are validated before a byte is written, so a crafted archive cannot escape the directory you chose.
6. **Open databases and scripts** — double-click a SQLite file (`db`, `sqlite`, `sqlite3`, …) to browse its tables and run SQL with a result grid; double-click a `.sql` or other text file to edit and save it.

Every operation answers with the reason it failed — `exists`, `outside-root`, `bad-archive-entry`, `too-large`, `database-error` — instead of a generic error.

**Everything stays inside the conversation's workspace.** Paths are resolved against the Session's own working directory and a path that leaves it is refused, so the page cannot read or write outside the folder the conversation serves.
