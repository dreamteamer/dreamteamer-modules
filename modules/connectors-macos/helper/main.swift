// dt-voice-memos-helper — helper version 1, frozen.
//
// The one program a person grants Full Disk Access to read the Apple Voice Memos store. It takes no path:
// the home comes from the system's user database, the store and its own folder (C) are compiled in, and the
// folder it reads is the caller's `--folder <name>` (exactly that name, after NFC) or `--all-folders` (every live
// memo, in a folder or in none; amendment A of cr-modules-020). It reads the store, writes only inside C, and never
// changes: a different file is a different program to macOS, so the grant holds only while the bytes do.
// Foundation, the system's SQLite3 and CommonCrypto; no network, no child process, no third-party code.
//
//   dt-voice-memos-helper version
//   dt-voice-memos-helper probe  --job <id> (--folder <name> | --all-folders)
//   dt-voice-memos-helper list   --job <id> (--folder <name> | --all-folders)
//   dt-voice-memos-helper export --job <id> (--folder <name> | --all-folders) --id <uuid> [--id <uuid> …]   (1 to 50)
//
// Exactly one of --folder and --all-folders; a name is 1 to 255 characters with no control character (Cc).
//
// Each answer is one JSON object, written whole to C/run/<job>.json.part and renamed to C/run/<job>.json
// (`version`, which has no job, prints it). Exit 0 when the verb answered, whatever it answered; 2 for
// bad-argument; 3 when the answer could not be written inside C (it is then printed, with no title in it).
//
// Built by helper/build.sh: `swiftc -O` for arm64 and x86_64 (macOS 12), no debug information and no prefix
// map, so the bytes depend on the source and the toolchain only; `lipo`, `strip -x`, signed ad hoc with the
// hardened runtime and no entitlements. The test harness compiles a logic variant of this same file with one
// compile-time condition, which re-roots the store and C under a folder it names; the shipped binary has none
// of that variant's code.
import CommonCrypto
import Foundation
import SQLite3

let HELPER_VERSION = 1
let STORE_SUFFIX = "/Library/Group Containers/group.com.apple.VoiceMemos.shared/Recordings"
let C_SUFFIX = "/Library/Application Support/dreamteamer-connectors-macos"
let MAX_IDS = 50
/** The longest folder name `--folder` takes, in Unicode scalars. */
let MAX_FOLDER = 255
/** The one flag that takes no value. */
let ALL_FOLDERS = "--all-folders"
/** A memo whose audio changed less than this long ago may still be recording or syncing. */
let SETTLE_SECONDS: Double = 120

// ── the test-only part: compiled into the logic variant, absent from the shipped binary ─────────────────

#if DT_HELPER_TEST
let EXTRA_FLAGS: Set<String> = ["--test-home"]
let EXTRA_VERBS: Set<String> = ["whoami"]
func rootFor(home: String, flags: [String: [String]]) -> String { flags["--test-home"]?.first ?? home }
func extraFlagValid(_ flag: String, _ value: String) -> Bool { value.hasPrefix("/") && !value.contains("\0") }
func runExtraVerb(_ verb: String, home: String) -> Int32 {
	printJSON(["home": home, "c": home + C_SUFFIX])
	return 0
}
#else
let EXTRA_FLAGS: Set<String> = []
let EXTRA_VERBS: Set<String> = []
func rootFor(home: String, flags: [String: [String]]) -> String { home }
func extraFlagValid(_ flag: String, _ value: String) -> Bool { false }
func runExtraVerb(_ verb: String, home: String) -> Int32 { 2 }
#endif

// ── output ──────────────────────────────────────────────────────────────────────────────────────────────

func jsonData(_ object: [String: Any]) -> Data {
	(try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{}".utf8)
}

func printJSON(_ object: [String: Any]) {
	var data = jsonData(object)
	data.append(0x0A)
	FileHandle.standardOutput.write(data)
}

// ── the home, from the user database ───────────────────────────────────────────────────────────────────

func userHome() -> String? {
	var record = passwd()
	var found: UnsafeMutablePointer<passwd>? = nil
	var size = sysconf(Int32(_SC_GETPW_R_SIZE_MAX))
	if size <= 0 { size = 16384 }
	var buffer = [CChar](repeating: 0, count: Int(size))
	let rc = getpwuid_r(getuid(), &record, &buffer, buffer.count, &found)
	guard rc == 0, found != nil, let dir = record.pw_dir else { return nil }
	let home = String(cString: dir)
	return home.hasPrefix("/") ? home : nil
}

// ── arguments ───────────────────────────────────────────────────────────────────────────────────────────

/** `^[a-z0-9-]{1,64}$`, scalar by scalar. */
func isJob(_ s: String) -> Bool {
	let u = Array(s.unicodeScalars)
	return (1...64).contains(u.count) && u.allSatisfy { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" }
}
/** `^[A-Za-z0-9-]{1,64}$`: the shape of the store's ZUNIQUEID. */
func isMemoId(_ s: String) -> Bool {
	let u = Array(s.unicodeScalars)
	return (1...64).contains(u.count)
		&& u.allSatisfy { ("a"..."z").contains($0) || ("A"..."Z").contains($0) || ("0"..."9").contains($0) || $0 == "-" }
}

struct Request {
	var verb: String
	var job: String?
	/** the folder's name; nil with --all-folders */
	var folder: String?
	var allFolders = false
	var ids: [String] = []
	var flags: [String: [String]] = [:]
}

/** The parsed request, or the reason it is a bad argument. A job that parsed is kept so the answer can be written. */
func parse(_ argv: [String]) -> (Request?, String, String?) {
	guard let verb = argv.first else { return (nil, "no verb", nil) }
	let allowed: Set<String>
	switch verb {
	case "version": allowed = EXTRA_FLAGS
	case "probe", "list": allowed = Set(["--job", "--folder", ALL_FOLDERS]).union(EXTRA_FLAGS)
	case "export": allowed = Set(["--job", "--folder", ALL_FOLDERS, "--id"]).union(EXTRA_FLAGS)
	default:
		if EXTRA_VERBS.contains(verb) { allowed = [] } else { return (nil, "unknown verb", nil) }
	}
	var flags: [String: [String]] = [:]
	var i = 1
	var reason: String? = nil
	while i < argv.count {
		let flag = argv[i]
		guard allowed.contains(flag) else { reason = "unknown flag"; break }
		if flag == ALL_FOLDERS {
			if flags[flag] != nil { reason = "a repeated flag"; break }
			flags[flag] = []
			i += 1
			continue
		}
		guard i + 1 < argv.count else { reason = "a value is missing"; break }
		let value = argv[i + 1]
		if flag != "--id", flags[flag] != nil { reason = "a repeated flag"; break }
		flags[flag, default: []].append(value)
		i += 2
	}
	let job = flags["--job"]?.first.flatMap { isJob($0) ? $0 : nil }
	if let reason = reason { return (nil, reason, job) }
	for (flag, values) in flags where EXTRA_FLAGS.contains(flag) {
		if !extraFlagValid(flag, values[0]) { return (nil, "a value is not allowed", job) }
	}
	var request = Request(verb: verb, flags: flags)
	if verb == "probe" || verb == "list" || verb == "export" {
		guard let jobValue = flags["--job"]?.first else { return (nil, "--job is missing", nil) }
		guard isJob(jobValue) else { return (nil, "--job is not a job id", nil) }
		request.job = jobValue
		let named = flags["--folder"]?.first
		let all = flags[ALL_FOLDERS] != nil
		guard (named != nil) != all else { return (nil, "exactly one of --folder and --all-folders", job) }
		if let folder = named {
			guard isFolderName(folder) else { return (nil, "--folder is not a folder name", job) }
			request.folder = folder
		}
		request.allFolders = all
	}
	if verb == "export" {
		let ids = flags["--id"] ?? []
		guard ids.count >= 1, ids.count <= MAX_IDS else { return (nil, "export takes 1 to \(MAX_IDS) ids", job) }
		var seen = Set<String>()
		for id in ids {
			guard isMemoId(id) else { return (nil, "an --id is not a memo id", job) }
			// one file per id in a folder that may not tell letter case apart
			guard seen.insert(id.lowercased()).inserted else { return (nil, "a repeated --id", job) }
		}
		request.ids = ids
	}
	return (request, "", job)
}

// ── the folder ──────────────────────────────────────────────────────────────────────────────────────────

func scalars(_ s: String) -> [UInt32] { s.precomposedStringWithCanonicalMapping.unicodeScalars.map { $0.value } }

/** 1 to 255 scalars, none a control character (general category Cc). */
func isFolderName(_ name: String) -> Bool {
	let u = Array(name.unicodeScalars)
	return (1...MAX_FOLDER).contains(u.count) && !u.contains { $0.properties.generalCategory == .control }
}

// ── files inside C ──────────────────────────────────────────────────────────────────────────────────────

func lstatOf(_ path: String) -> stat? {
	var s = stat()
	return lstat(path, &s) == 0 ? s : nil
}
func isRealOwnedDirectory(_ s: stat) -> Bool { (s.st_mode & S_IFMT) == S_IFDIR && s.st_uid == getuid() }

enum Place { case ok, missing, foreign }
func place(_ path: String) -> Place {
	guard let s = lstatOf(path) else { return .missing }
	return isRealOwnedDirectory(s) ? .ok : .foreign
}

/** A folder the helper makes (0700), or one already there that is a real folder of this user and not a link. */
func ensureFolder(_ path: String) -> Bool {
	switch place(path) {
	case .ok: return true
	case .foreign: return false
	case .missing:
		if mkdir(path, 0o700) == 0 { return true }
		return place(path) == .ok
	}
}

/** The first entry under `dir` (relative) that is a link, or is not this user's, or is neither a file nor a folder. */
func plantedUnder(_ dir: String, _ relative: String) -> String? {
	guard let names = try? FileManager.default.contentsOfDirectory(atPath: dir) else { return nil }
	for name in names.sorted() {
		let path = dir + "/" + name
		let rel = relative + "/" + name
		guard let s = lstatOf(path) else { continue }
		let kind = s.st_mode & S_IFMT
		if s.st_uid != getuid() { return rel }
		if kind == S_IFDIR {
			if let found = plantedUnder(path, rel) { return found }
		} else if kind != S_IFREG {
			return rel
		}
	}
	return nil
}

/** Remove one entry under C that the helper made (never through a link: removal acts on the entry itself). */
func removeEntry(_ path: String) {
	guard lstatOf(path) != nil else { return }
	try? FileManager.default.removeItem(atPath: path)
}

/** A new file, never through a link and never over one that is there. */
func createExclusive(_ path: String) -> Int32 {
	open(path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
}

func writeAll(_ fd: Int32, _ data: Data) -> Bool {
	data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> Bool in
		guard var p = raw.baseAddress else { return true }
		var left = raw.count
		while left > 0 {
			let n = write(fd, p, left)
			if n < 0 {
				if errno == EINTR { continue }
				return false
			}
			p = p.advanced(by: n)
			left -= n
		}
		return true
	}
}

struct Layout {
	let root: String
	let store: String
	let c: String
	var run: String { c + "/run" }
	var tmp: String { c + "/tmp" }
	var export: String { c + "/export" }
}

/** Write the answer: whole to <job>.json.part, then renamed. False when it could not be written. */
func answer(_ layout: Layout, _ job: String, _ object: [String: Any]) -> Bool {
	let final = layout.run + "/" + job + ".json"
	let part = final + ".part"
	removeEntry(part)
	let fd = createExclusive(part)
	guard fd >= 0 else { return false }
	let ok = writeAll(fd, jsonData(object)) && fsync(fd) == 0
	close(fd)
	guard ok, rename(part, final) == 0 else {
		removeEntry(part)
		return false
	}
	return true
}

// ── reading the store ───────────────────────────────────────────────────────────────────────────────────

enum ReadError: Error { case refused(String), schema([String: Any]) }

func errnoName(_ code: Int32) -> String {
	switch code {
	case EPERM: return "EPERM"
	case EACCES: return "EACCES"
	case ENOENT: return "ENOENT"
	case ENOTDIR: return "ENOTDIR"
	case ELOOP: return "ELOOP"
	default: return "errno \(code)"
	}
}

/** Copy one file of the store into the job's own folder. False when it is not there; throws when it cannot be read. */
func copyStoreFile(_ from: String, _ to: String, optional: Bool) throws -> Bool {
	let src = open(from, O_RDONLY | O_NOFOLLOW)
	if src < 0 {
		let code = errno
		if optional && code == ENOENT { return false }
		throw ReadError.refused(errnoName(code))
	}
	defer { close(src) }
	let dst = createExclusive(to)
	guard dst >= 0 else { throw ReadError.refused("the job folder") }
	defer { close(dst) }
	var buffer = [UInt8](repeating: 0, count: 1 << 16)
	while true {
		let n = read(src, &buffer, buffer.count)
		if n < 0 {
			if errno == EINTR { continue }
			throw ReadError.refused(errnoName(errno))
		}
		if n == 0 { break }
		guard writeAll(dst, Data(buffer[0..<n])) else { throw ReadError.refused("the job folder") }
	}
	return true
}

struct Memo {
	let id: String
	let date: Double?
	let duration: Double?
	let title: String
	let path: String?
	let folder: Int64?
	let live: Bool
}

struct Store {
	var folders: [(pk: Int64, name: String)] = []
	var memos: [Memo] = []
}

let RECORDING_COLUMNS = ["ZUNIQUEID", "ZDATE", "ZDURATION", "ZENCRYPTEDTITLE", "ZPATH", "ZFOLDER", "ZEVICTIONDATE"]
let FOLDER_COLUMNS = ["Z_PK", "ZENCRYPTEDNAME"]

func text(_ stmt: OpaquePointer?, _ i: Int32) -> String? {
	guard sqlite3_column_type(stmt, i) != SQLITE_NULL, let p = sqlite3_column_text(stmt, i) else { return nil }
	return String(cString: p)
}
func real(_ stmt: OpaquePointer?, _ i: Int32) -> Double? {
	sqlite3_column_type(stmt, i) == SQLITE_NULL ? nil : sqlite3_column_double(stmt, i)
}
func integer(_ stmt: OpaquePointer?, _ i: Int32) -> Int64? {
	sqlite3_column_type(stmt, i) == SQLITE_NULL ? nil : sqlite3_column_int64(stmt, i)
}

func columns(_ db: OpaquePointer?, _ table: String) -> [String] {
	var stmt: OpaquePointer? = nil
	guard sqlite3_prepare_v2(db, "PRAGMA table_info(\(table))", -1, &stmt, nil) == SQLITE_OK else { return [] }
	defer { sqlite3_finalize(stmt) }
	var found: [String] = []
	while sqlite3_step(stmt) == SQLITE_ROW { if let name = text(stmt, 1) { found.append(name) } }
	return found
}

/**
 * The database copied into C/tmp/<job>/ (with its -wal and -shm), read into memory, closed, and that folder
 * removed — all before the first byte of audio is copied. Titles are kept only for memos in `scope`: a memo of the
 * named folder, or, with every folder, any memo (a folder's or none).
 */
func readStore(_ layout: Layout, job: String, scope: Scope) throws -> Store {
	let work = layout.tmp + "/" + job
	removeEntry(work)
	guard mkdir(work, 0o700) == 0 else { throw ReadError.refused("the job folder") }
	defer { removeEntry(work) }
	_ = try copyStoreFile(layout.store + "/CloudRecordings.db", work + "/CloudRecordings.db", optional: false)
	for side in ["-wal", "-shm"] {
		_ = try copyStoreFile(layout.store + "/CloudRecordings.db" + side, work + "/CloudRecordings.db" + side, optional: true)
	}
	var db: OpaquePointer? = nil
	defer { sqlite3_close(db) }
	guard sqlite3_open_v2(work + "/CloudRecordings.db", &db, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK else {
		throw ReadError.schema(["error": "the database copy cannot be opened"])
	}
	let recordingColumns = columns(db, "ZCLOUDRECORDING")
	let folderColumns = columns(db, "ZFOLDER")
	let missing = RECORDING_COLUMNS.filter { !recordingColumns.contains($0) } + FOLDER_COLUMNS.filter { !folderColumns.contains($0) }
	if !missing.isEmpty {
		throw ReadError.schema(["found": ["ZCLOUDRECORDING": recordingColumns, "ZFOLDER": folderColumns], "missing": missing])
	}

	var store = Store()
	var stmt: OpaquePointer? = nil
	guard sqlite3_prepare_v2(db, "SELECT Z_PK, ZENCRYPTEDNAME FROM ZFOLDER", -1, &stmt, nil) == SQLITE_OK else {
		throw ReadError.schema(["error": "ZFOLDER cannot be read"])
	}
	while sqlite3_step(stmt) == SQLITE_ROW {
		if let pk = integer(stmt, 0) { store.folders.append((pk, text(stmt, 1) ?? "")) }
	}
	sqlite3_finalize(stmt)
	let wantedPKs = Set(store.folders.filter { scope.names($0.name) }.map { $0.pk })

	let sql = "SELECT ZUNIQUEID, ZDATE, ZDURATION, ZENCRYPTEDTITLE, ZPATH, ZFOLDER, ZEVICTIONDATE FROM ZCLOUDRECORDING"
	guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else {
		throw ReadError.schema(["error": "ZCLOUDRECORDING cannot be read"])
	}
	while sqlite3_step(stmt) == SQLITE_ROW {
		guard let id = text(stmt, 0) else { continue }
		let folder = integer(stmt, 5)
		let keep = scope.all || (folder.map { wantedPKs.contains($0) } ?? false)
		store.memos.append(
			Memo(
				id: id, date: real(stmt, 1), duration: real(stmt, 2),
				title: keep ? (text(stmt, 3) ?? "") : "", path: keep ? text(stmt, 4) : nil,
				folder: folder, live: sqlite3_column_type(stmt, 6) == SQLITE_NULL))
	}
	sqlite3_finalize(stmt)
	return store
}

// ── a memo's audio, and whether it is whole ────────────────────────────────────────────────────────────

func resolved(_ path: String) -> String? {
	guard let p = realpath(path, nil) else { return nil }
	defer { free(p) }
	return String(cString: p)
}

struct Look: Equatable {
	let size: Int64
	let seconds: Int
	let nanos: Int
}
func look(_ path: String) -> Look? {
	var s = stat()
	guard stat(path, &s) == 0, (s.st_mode & S_IFMT) == S_IFREG else { return nil }
	return Look(size: Int64(s.st_size), seconds: s.st_mtimespec.tv_sec, nanos: s.st_mtimespec.tv_nsec)
}
func now() -> Double { Date().timeIntervalSince1970 }

struct Entry {
	let memo: Memo
	var state: String
	var file: String?
	var ext: String
	var size: Int64
}

/** The memos a request reads: those of one folder, by its exact name after NFC, or every live memo. */
struct Scope {
	let all: Bool
	let name: [UInt32]
	func names(_ folder: String) -> Bool { !all && scalars(folder) == name }
}

/** Each live memo in scope with its file state: absent, outside-store, unsettled or settled (7.4). */
func entries(_ store: Store, _ layout: Layout, scope: Scope, folderPKs: Set<Int64>) -> [Entry] {
	let storeReal = resolved(layout.store) ?? layout.store
	var list: [Entry] = []
	for memo in store.memos
	where memo.live && (scope.all || memo.folder.map({ folderPKs.contains($0) }) == true) {
		var entry = Entry(memo: memo, state: "absent", file: nil, ext: "", size: 0)
		defer { list.append(entry) }
		guard let raw = memo.path, !raw.isEmpty else { continue }
		let candidate = raw.hasPrefix("/") ? raw : layout.store + "/" + raw
		guard let real = resolved(candidate) else { continue }
		guard real.hasPrefix(storeReal + "/") else {
			entry.state = "outside-store"
			continue
		}
		let ext = (real as NSString).pathExtension.lowercased()
		guard ext == "m4a" || ext == "qta", let first = look(real), first.size > 0 else { continue }
		entry.file = real
		entry.ext = ext
		entry.size = first.size
		let age = now() - (Double(first.seconds) + Double(first.nanos) / 1e9)
		if (memo.duration ?? 0) <= 0 || age < SETTLE_SECONDS {
			entry.state = "unsettled"
		} else {
			entry.state = "settled"
		}
	}
	// two looks one second apart: a size or a time that moves is a file still being written
	let watched = list.indices.filter { list[$0].state == "settled" }
	if !watched.isEmpty {
		let before = watched.map { list[$0].file.flatMap(look) }
		sleep(1)
		for (k, i) in watched.enumerated() where before[k] == nil || list[i].file.flatMap(look) != before[k] {
			list[i].state = "unsettled"
		}
	}
	return list
}

let ISO: ISO8601DateFormatter = {
	let f = ISO8601DateFormatter()
	f.formatOptions = [.withInternetDateTime]
	return f
}()
func instant(_ apple: Double?) -> Any {
	guard let apple = apple else { return NSNull() }
	return ISO.string(from: Date(timeIntervalSinceReferenceDate: apple.rounded(.down)))
}

// ── export ──────────────────────────────────────────────────────────────────────────────────────────────

func hex(_ digest: [UInt8]) -> String { digest.map { String(format: "%02x", $0) }.joined() }

/** Copy one settled memo's audio to C/export/<job>/<uuid>.<ext>; looked at before and after, removed when it moved. */
func exportOne(_ entry: Entry, to folder: String) -> [String: Any] {
	let id = entry.memo.id
	guard let file = entry.file, let before = look(file) else { return ["id": id, "state": "absent"] }
	let target = folder + "/" + id + "." + entry.ext
	let src = open(file, O_RDONLY | O_NOFOLLOW)
	guard src >= 0 else { return ["id": id, "state": "absent"] }
	defer { close(src) }
	let dst = createExclusive(target)
	guard dst >= 0 else { return ["id": id, "state": "unsettled"] }
	var context = CC_SHA256_CTX()
	CC_SHA256_Init(&context)
	var buffer = [UInt8](repeating: 0, count: 1 << 16)
	var total: Int64 = 0
	var ok = true
	while true {
		let n = read(src, &buffer, buffer.count)
		if n < 0 {
			if errno == EINTR { continue }
			ok = false
			break
		}
		if n == 0 { break }
		buffer.withUnsafeBytes { _ = CC_SHA256_Update(&context, $0.baseAddress, CC_LONG(n)) }
		guard writeAll(dst, Data(buffer[0..<n])) else {
			ok = false
			break
		}
		total += Int64(n)
	}
	if ok && fsync(dst) != 0 { ok = false }
	close(dst)
	let after = look(file)
	guard ok, after == before, total == before.size else {
		removeEntry(target)
		return ["id": id, "state": "unsettled"]
	}
	var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
	CC_SHA256_Final(&digest, &context)
	return ["id": id, "state": "exported", "size": total, "sha256": hex(digest)]
}

// ── the verbs ───────────────────────────────────────────────────────────────────────────────────────────

func sysctlString(_ name: String) -> String? {
	var size = 0
	guard sysctlbyname(name, nil, &size, nil, 0) == 0, size > 0 else { return nil }
	var buffer = [CChar](repeating: 0, count: size)
	guard sysctlbyname(name, &buffer, &size, nil, 0) == 0 else { return nil }
	return String(cString: buffer)
}
func translated() -> Bool {
	var value: Int32 = 0
	var size = MemoryLayout<Int32>.size
	return sysctlbyname("sysctl.proc_translated", &value, &size, nil, 0) == 0 && value == 1
}
func architecture() -> String {
	#if arch(arm64)
		return "arm64"
	#else
		return "x86_64"
	#endif
}

func version() -> [String: Any] {
	let product = sysctlString("kern.osproductversion") ?? "unknown"
	let build = sysctlString("kern.osversion") ?? "unknown"
	return [
		"helper": HELPER_VERSION, "verb": "version", "outcome": "ok", "arch": architecture(),
		"translated": translated(), "macos": "\(product) (\(build))",
	]
}

func base(_ request: Request, _ outcome: String) -> [String: Any] {
	["helper": HELPER_VERSION, "verb": request.verb, "job": request.job ?? "", "outcome": outcome]
}

func handle(_ request: Request, _ layout: Layout) -> [String: Any] {
	let folder = request.folder ?? ""
	let scope = Scope(all: request.allFolders, name: scalars(folder))
	let store: Store
	do {
		store = try readStore(layout, job: request.job ?? "", scope: scope)
	} catch ReadError.refused(let reason) {
		var r = base(request, "refused")
		r["reason"] = reason
		return r
	} catch ReadError.schema(let detail) {
		var r = base(request, "schema-unsupported")
		for (k, v) in detail { r[k] = v }
		return r
	} catch {
		return base(request, "refused")
	}
	let folderPKs = Set(store.folders.filter { scope.names($0.name) }.map { $0.pk })
	let live = store.memos.filter { $0.live }
	/** what each answer says of the folder: its name and whether it exists, or every folder (which always does) */
	let named: [String: Any] =
		scope.all ? ["all": true, "exists": true] : ["name": folder, "exists": !folderPKs.isEmpty]
	/** whether a folder named exactly `*` exists: `*` means every folder to the caller, so it is told, as a boolean */
	let starFolder = store.folders.contains { scalars($0.name) == scalars("*") }

	switch request.verb {
	case "probe":
		var counts: [Int64: Int] = [:]
		for memo in live { if let f = memo.folder { counts[f, default: 0] += 1 } }
		var r = base(request, "ok")
		r["store"] = "readable"
		r["schema"] = "supported"
		r["folder"] = named.merging([
			"memos": scope.all ? live.count : folderPKs.reduce(0) { $0 + (counts[$1] ?? 0) }
		]) { a, _ in a }
		r["folders"] = store.folders.count
		r["star_folder"] = starFolder
		return r
	case "list":
		var shared: [Int64: Int] = [:]
		for memo in live { if let d = memo.date { shared[Int64(d.rounded(.down)), default: 0] += 1 } }
		let listed = entries(store, layout, scope: scope, folderPKs: folderPKs).map { e -> [String: Any] in
			let second = e.memo.date.map { Int64($0.rounded(.down)) }
			return [
				"id": e.memo.id, "started": instant(e.memo.date), "duration": e.memo.duration ?? NSNull(),
				"title": e.memo.title, "ext": e.ext, "size": e.size, "file_state": e.state,
				"shared_instant": second.map { (shared[$0] ?? 1) - 1 } ?? 0,
			]
		}
		var r = base(request, "ok")
		r["folder"] = named
		r["memos"] = listed
		r["folders"] = store.folders.count
		r["star_folder"] = starFolder
		return r
	default:  // export
		let set = Dictionary(
			entries(store, layout, scope: scope, folderPKs: folderPKs).map { ($0.memo.id, $0) }, uniquingKeysWith: { a, _ in a })
		var results: [[String: Any]] = []
		var folderReady = false
		let target = layout.export + "/" + (request.job ?? "")
		for id in request.ids {
			guard let entry = set[id] else {
				results.append(["id": id, "state": "out-of-scope"])
				continue
			}
			guard entry.state == "settled" else {
				results.append(["id": id, "state": entry.state])
				continue
			}
			if !folderReady {
				removeEntry(target)
				folderReady = mkdir(target, 0o700) == 0
			}
			results.append(folderReady ? exportOne(entry, to: target) : ["id": id, "state": "unsettled"])
		}
		var r = base(request, "ok")
		r["folder"] = named
		r["results"] = results
		return r
	}
}

// ── main ────────────────────────────────────────────────────────────────────────────────────────────────

func main() -> Int32 {
	let argv = Array(CommandLine.arguments.dropFirst())
	let (parsed, reason, parsedJob) = parse(argv)
	guard let home = userHome() else {
		printJSON(["helper": HELPER_VERSION, "outcome": "refused", "reason": "no home in the user database"])
		return 3
	}
	let root = rootFor(home: home, flags: parsed?.flags ?? [:])
	let layout = Layout(root: root, store: root + STORE_SUFFIX, c: root + C_SUFFIX)

	guard let request = parsed else {
		let object: [String: Any] = [
			"helper": HELPER_VERSION, "verb": argv.first ?? "", "job": parsedJob ?? "", "outcome": "bad-argument",
			"reason": reason,
		]
		printJSON(object)
		// written too, when the job is a job id and C is there to hold it; nothing else is opened
		if let job = parsedJob, place(layout.c) == .ok, place(layout.run) == .ok, plantedUnder(layout.run, "run") == nil {
			_ = answer(layout, job, object)
		}
		return 2
	}
	if request.verb == "version" {
		printJSON(version())
		return 0
	}
	if EXTRA_VERBS.contains(request.verb) { return runExtraVerb(request.verb, home: home) }
	let job = request.job ?? ""

	// C and the three folders the helper writes through: real folders of this user, never links
	for folder in [layout.c, layout.run, layout.tmp, layout.export] where !ensureFolder(folder) {
		let rel = folder == layout.c ? "." : String(folder.dropFirst(layout.c.count + 1))
		printJSON(base(request, "staging-not-a-folder").merging(["where": rel]) { a, _ in a })
		return 3
	}
	if let planted = plantedUnder(layout.run, "run") {
		printJSON(base(request, "staging-not-a-folder").merging(["where": planted]) { a, _ in a })
		return 3
	}
	if let planted = plantedUnder(layout.tmp, "tmp") ?? plantedUnder(layout.export, "export") {
		let object = base(request, "staging-not-a-folder").merging(["where": planted]) { a, _ in a }
		if !answer(layout, job, object) {
			printJSON(object)
			return 3
		}
		return 0
	}
	// what an earlier run left in tmp/ (a database copy holds every title) goes first
	for name in (try? FileManager.default.contentsOfDirectory(atPath: layout.tmp)) ?? [] {
		removeEntry(layout.tmp + "/" + name)
	}
	let object = handle(request, layout)
	if !answer(layout, job, object) {
		var safe = base(request, "staging-not-a-folder")
		safe["where"] = "run"
		printJSON(safe)
		return 3
	}
	return 0
}

exit(main())
