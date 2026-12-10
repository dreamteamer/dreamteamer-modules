// dt-voice-memos-helper — helper version 1, frozen.
//
// The one program a person grants Full Disk Access, with two jobs and no third (decision 15 of cr-modules-020): to
// read the Apple Voice Memos store, and to copy screenshots from the top level of the Desktop. It takes no path:
// the home comes from the system's user database, the store, the Desktop and its own folder (C) are compiled in,
// and the Voice Memos folder it reads is the caller's `--folder <name>` (exactly that name, after NFC) or
// `--all-folders` (every live memo, in a folder or in none; amendment A of cr-modules-020). It reads those two
// places, writes only inside C, and never changes: a different file is a different program to macOS, so the grant
// holds only while the bytes do. Foundation, the system's SQLite3 and CommonCrypto; no network, no child process,
// no third-party code.
//
//   dt-voice-memos-helper version
//   dt-voice-memos-helper probe  --job <id> (--folder <name> | --all-folders)
//   dt-voice-memos-helper list   --job <id> (--folder <name> | --all-folders)
//   dt-voice-memos-helper export --job <id> (--folder <name> | --all-folders) --id <uuid> [--id <uuid> …]   (1 to 50)
//   dt-voice-memos-helper screenshots --job <id> --from <instant> --to <instant> [--skip <filename> …]
//
// Exactly one of --folder and --all-folders; a name is 1 to 255 characters with no control character (Cc).
// `screenshots` copies, into C/export/<job>/, each regular file at the top level of the Desktop that macOS marked
// as a screenshot (the extended attribute com.apple.metadata:kMDItemIsScreenCapture, true, read from the open
// file), that is a PNG, JPEG, HEIC or TIFF under 50 MB, and was born inside the window: --to after --from, at most
// 24 hours apart, --from no earlier than 14 days before the helper's clock and --to no later than an hour after it.
// The Desktop is opened once, by handle, and never through a link; nothing in a subfolder or a package is read.
// The screenshot location setting (com.apple.screencapture location) is read once, only to refuse: unset, or the
// Desktop's own path in words, it passes; anything else answers source-out-of-bounds, and its path is never opened.
// Of a file it does not copy, only a count by reason leaves the helper, never its name.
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
/** The screenshots verb's window: at most a day long, from at most 14 days back, to at most an hour ahead. */
let WINDOW_MAX: Double = 24 * 3600
let LOOKBACK: Double = 14 * 24 * 3600
let AHEAD: Double = 3600
/** The largest screenshot copied. */
let MAX_IMAGE: Int64 = 50 * 1024 * 1024
/** The mark macOS writes on a screenshot it takes, whatever the system's language (measured on macOS 26.6). */
let SCREENSHOT_MARK = "com.apple.metadata:kMDItemIsScreenCapture"

// ── the test-only part: compiled into the logic variant, absent from the shipped binary ─────────────────

#if DT_HELPER_TEST
// --test-home re-roots the store, the Desktop and C; --test-location stands for the screenshot location setting
// (absent: unset; the variant never reads the real one); --test-pause <dir> holds the screenshots verb at a named
// point while <dir>/<point>.want exists: it writes <point>.held and waits (at most 20 s) for <point>.go.
let EXTRA_FLAGS: Set<String> = ["--test-home", "--test-location", "--test-pause"]
let EXTRA_VERBS: Set<String> = ["whoami"]
func rootFor(home: String, flags: [String: [String]]) -> String {
	if let given = flags["--test-home"]?.first { return given }
	// a bad argument parses no flags: the test home is still read off the command line, so a test of a bad
	// argument writes its answer under the test home and never under the real one
	let argv = CommandLine.arguments
	if let i = argv.firstIndex(of: "--test-home"), i + 1 < argv.count, argv[i + 1].hasPrefix("/") { return argv[i + 1] }
	return home
}
func extraFlagValid(_ flag: String, _ value: String) -> Bool {
	flag == "--test-location" ? !value.contains("\0") : value.hasPrefix("/") && !value.contains("\0")
}
func runExtraVerb(_ verb: String, home: String) -> Int32 {
	printJSON(["home": home, "c": home + C_SUFFIX])
	return 0
}
func screenshotLocation(_ flags: [String: [String]]) -> String? { flags["--test-location"]?.first }
func pause(_ flags: [String: [String]], _ point: String) {
	guard let dir = flags["--test-pause"]?.first, FileManager.default.fileExists(atPath: dir + "/" + point + ".want")
	else { return }
	FileManager.default.createFile(atPath: dir + "/" + point + ".held", contents: nil)
	for _ in 0..<400 where !FileManager.default.fileExists(atPath: dir + "/" + point + ".go") { usleep(50_000) }
}
#else
let EXTRA_FLAGS: Set<String> = []
let EXTRA_VERBS: Set<String> = []
func rootFor(home: String, flags: [String: [String]]) -> String { home }
func extraFlagValid(_ flag: String, _ value: String) -> Bool { false }
func runExtraVerb(_ verb: String, home: String) -> Int32 { 2 }
/** The screenshot location setting, read once and only compared as text: nil when unset, "" when not a string. */
func screenshotLocation(_ flags: [String: [String]]) -> String? {
	guard let value = CFPreferencesCopyAppValue("location" as CFString, "com.apple.screencapture" as CFString) else {
		return nil
	}
	return (value as? String) ?? ""
}
func pause(_ flags: [String: [String]], _ point: String) {}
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
	/** screenshots: the window, as given, and the names already staged */
	var from: Date?
	var to: Date?
	var skip: Set<String> = []
	var flags: [String: [String]] = [:]
}

/** An instant as `2026-12-10T09:30:00Z` or with an offset (`+02:00`); nil for anything else. */
func parseInstant(_ s: String) -> Date? {
	guard s.unicodeScalars.count <= 40 else { return nil }
	return ISO.date(from: s)
}
/** A bare file name: 1 to 255 bytes of UTF-8, no `/`, no NUL, not starting with a dot (so not `.` or `..`). */
func isBareName(_ s: String) -> Bool {
	let bytes = s.utf8.count
	return (1...255).contains(bytes) && !s.contains("/") && !s.contains("\0") && !s.hasPrefix(".")
}

/** The parsed request, or the reason it is a bad argument. A job that parsed is kept so the answer can be written. */
func parse(_ argv: [String]) -> (Request?, String, String?) {
	guard let verb = argv.first else { return (nil, "no verb", nil) }
	let allowed: Set<String>
	switch verb {
	case "version": allowed = EXTRA_FLAGS
	case "probe", "list": allowed = Set(["--job", "--folder", ALL_FOLDERS]).union(EXTRA_FLAGS)
	case "export": allowed = Set(["--job", "--folder", ALL_FOLDERS, "--id"]).union(EXTRA_FLAGS)
	case "screenshots": allowed = Set(["--job", "--from", "--to", "--skip"]).union(EXTRA_FLAGS)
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
		if flag != "--id", flag != "--skip", flags[flag] != nil { reason = "a repeated flag"; break }
		flags[flag, default: []].append(value)
		i += 2
	}
	let job = flags["--job"]?.first.flatMap { isJob($0) ? $0 : nil }
	if let reason = reason { return (nil, reason, job) }
	for (flag, values) in flags where EXTRA_FLAGS.contains(flag) {
		if !extraFlagValid(flag, values[0]) { return (nil, "a value is not allowed", job) }
	}
	var request = Request(verb: verb, flags: flags)
	if verb == "screenshots" {
		guard let jobValue = flags["--job"]?.first else { return (nil, "--job is missing", nil) }
		guard isJob(jobValue) else { return (nil, "--job is not a job id", nil) }
		request.job = jobValue
		guard let from = flags["--from"]?.first.flatMap(parseInstant) else { return (nil, "--from is not an instant", job) }
		guard let to = flags["--to"]?.first.flatMap(parseInstant) else { return (nil, "--to is not an instant", job) }
		request.from = from
		request.to = to
		for name in flags["--skip"] ?? [] {
			guard isBareName(name) else { return (nil, "a --skip is not a bare file name", job) }
			request.skip.insert(name)
		}
		return (request, "", job)
	}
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

func isRealOwnedDirectory(_ s: stat) -> Bool { (s.st_mode & S_IFMT) == S_IFDIR && s.st_uid == getuid() }


/** The first entry under a folder held open (named relative to C) that is a link, or is not this user's, or is
 *  neither a file nor a folder; read through the handle, so only an entry inside C can ever be named. */
func plantedUnder(_ dir: Int32, _ relative: String) -> String? {
	for name in names(of: dir) where name != "." && name != ".." {
		let rel = relative + "/" + name
		var s = stat()
		guard fstatat(dir, name, &s, AT_SYMLINK_NOFOLLOW) == 0 else { continue }
		if s.st_uid != getuid() { return rel }
		let kind = s.st_mode & S_IFMT
		if kind == S_IFDIR {
			let sub = openat(dir, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
			guard sub >= 0 else { return rel }
			defer { close(sub) }
			if let found = plantedUnder(sub, rel) { return found }
		} else if kind != S_IFREG {
			return rel
		}
	}
	return nil
}

// Every write and every removal inside C goes through a folder the helper holds open: C itself, opened from the
// home's handle one component at a time and never through a link, and run/, tmp/, export/ and each job's folder,
// opened from it the same way. A folder renamed away, or swapped for a link, after it was opened changes nothing the
// helper writes or removes: the handle still names the folder it opened, inside C.

/** The folders the helper writes through, held open for the run. */
struct Dirs {
	let c: Int32
	let run: Int32
	let tmp: Int32
	let export: Int32
}
var HELD = Dirs(c: -1, run: -1, tmp: -1, export: -1)

/** `name` in a folder held open, as a folder handle: a real folder of this user and never a link; made (0700) when
 *  `create` and missing. nil when it is anything else, or cannot be opened. */
func subfolder(_ parent: Int32, _ name: String, create: Bool = true) -> Int32? {
	if create && mkdirat(parent, name, 0o700) != 0 && errno != EEXIST { return nil }
	let fd = openat(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
	guard fd >= 0 else { return nil }
	var s = stat()
	guard fstat(fd, &s) == 0, isRealOwnedDirectory(s) else {
		close(fd)
		return nil
	}
	return fd
}

/** C, opened from the home's handle a component at a time, never through a link; made (0700) when `create`. */
func openC(_ root: String, create: Bool) -> Int32? {
	var fd = open(root, O_RDONLY | O_DIRECTORY)
	guard fd >= 0 else { return nil }
	let parts = C_SUFFIX.split(separator: "/").map(String.init)
	for (i, part) in parts.enumerated() {
		let next: Int32?
		if i == parts.count - 1 {
			next = subfolder(fd, part, create: create)
		} else {
			let n = openat(fd, part, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
			next = n >= 0 ? n : nil
		}
		close(fd)
		guard let n = next else { return nil }
		fd = n
	}
	return fd
}

/** Remove `name` from a folder held open, a folder's contents first; never through a link (a link is unlinked). */
func removeAt(_ dir: Int32, _ name: String) {
	let sub = openat(dir, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
	if sub >= 0 {
		for n in names(of: sub) where n != "." && n != ".." { removeAt(sub, n) }
		close(sub)
		unlinkat(dir, name, AT_REMOVEDIR)
	} else {
		unlinkat(dir, name, 0)
	}
}

/** A new file in a folder held open, never through a link and never over one that is there. */
func createAt(_ dir: Int32, _ name: String) -> Int32 {
	openat(dir, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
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
}

/** Write the answer into run/ (held open): whole to <job>.json.part, then renamed. False when it could not be. */
func answer(_ run: Int32, _ job: String, _ object: [String: Any]) -> Bool {
	let final = job + ".json"
	let part = final + ".part"
	removeAt(run, part)
	let fd = createAt(run, part)
	guard fd >= 0 else { return false }
	let ok = writeAll(fd, jsonData(object)) && fsync(fd) == 0
	close(fd)
	guard ok, renameat(run, part, run, final) == 0 else {
		removeAt(run, part)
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

/** The whole of one file of the store, read from the open file. nil when it is not there and `optional`; throws
 *  when it cannot be read. */
func readWhole(_ path: String, optional: Bool) throws -> [UInt8]? {
	let fd = open(path, O_RDONLY | O_NOFOLLOW)
	if fd < 0 {
		let code = errno
		if optional && code == ENOENT { return nil }
		throw ReadError.refused(errnoName(code))
	}
	defer { close(fd) }
	var out: [UInt8] = []
	var buffer = [UInt8](repeating: 0, count: 1 << 16)
	while true {
		let n = read(fd, &buffer, buffer.count)
		if n < 0 {
			if errno == EINTR { continue }
			throw ReadError.refused(errnoName(errno))
		}
		if n == 0 { break }
		out.append(contentsOf: buffer[0..<n])
	}
	return out
}

func be32(_ b: [UInt8], _ i: Int) -> UInt32 {
	UInt32(b[i]) << 24 | UInt32(b[i + 1]) << 16 | UInt32(b[i + 2]) << 8 | UInt32(b[i + 3])
}
func le32(_ b: [UInt8], _ i: Int) -> UInt32 {
	UInt32(b[i + 3]) << 24 | UInt32(b[i + 2]) << 16 | UInt32(b[i + 1]) << 8 | UInt32(b[i])
}

/**
 * The committed frames of the store's write-ahead log applied to the database's image, as SQLite's own recovery
 * applies them: the header's magic, page size and checksum checked, then each frame while its salts match the
 * header's and its cumulative checksum holds, a frame's page kept only once a commit frame (a non-zero database
 * size) closes its transaction. A torn or stale tail is left out, as SQLite leaves it out.
 */
/** The most pages a database image may take: 512 MiB at the 4 KiB page Voice Memos uses, 8 GiB at the largest. */
let MAX_PAGES = 131_072

func applyWAL(_ db: inout [UInt8], _ wal: [UInt8]) {
	guard wal.count >= 32 else { return }
	let magic = be32(wal, 0)
	guard magic == 0x377f_0682 || magic == 0x377f_0683 else { return }
	let bigEndian = magic & 1 == 1
	let pageSize = Int(be32(wal, 8))
	guard pageSize >= 512, pageSize <= 65536, pageSize & (pageSize - 1) == 0 else { return }
	func checksum(_ s: (UInt32, UInt32), _ from: Int, _ to: Int) -> (UInt32, UInt32) {
		var (s0, s1) = s
		var i = from
		while i < to {
			let x0 = bigEndian ? be32(wal, i) : le32(wal, i)
			let x1 = bigEndian ? be32(wal, i + 4) : le32(wal, i + 4)
			s0 = s0 &+ x0 &+ s1
			s1 = s1 &+ x1 &+ s0
			i += 8
		}
		return (s0, s1)
	}
	var sum = checksum((0, 0), 0, 24)
	guard sum.0 == be32(wal, 24), sum.1 == be32(wal, 28) else { return }
	let salt = (be32(wal, 16), be32(wal, 20))
	var pending: [(page: Int, at: Int)] = []
	var offset = 32
	while offset + 24 + pageSize <= wal.count {
		guard be32(wal, offset + 8) == salt.0, be32(wal, offset + 12) == salt.1 else { break }
		sum = checksum(sum, offset, offset + 8)
		sum = checksum(sum, offset + 24, offset + 24 + pageSize)
		guard sum.0 == be32(wal, offset + 16), sum.1 == be32(wal, offset + 20) else { break }
		let page = Int(be32(wal, offset))
		guard page >= 1, page <= MAX_PAGES else { break }
		pending.append((page, offset + 24))
		let size = Int(be32(wal, offset + 4))
		if size != 0 {
			// a commit names the database's size in pages: a page past it is no part of the database (SQLite reads
			// none), and a size past MAX_PAGES is no log of this store; neither is ever allocated
			guard size <= MAX_PAGES else { break }
			for (p, at) in pending where p <= size {
				let start = (p - 1) * pageSize
				if db.count < start + pageSize {
					db.append(contentsOf: [UInt8](repeating: 0, count: start + pageSize - db.count))
				}
				db.replaceSubrange(start..<start + pageSize, with: wal[at..<at + pageSize])
			}
			pending.removeAll()
			if db.count > size * pageSize { db.removeSubrange(size * pageSize..<db.count) }
		}
		offset += 24 + pageSize
	}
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
 * The database read into memory: the store's CloudRecordings.db and its write-ahead log, each read whole from the
 * open file, the log's committed frames applied (applyWAL), and the image handed to SQLite in memory
 * (sqlite3_deserialize, read-only). SQLite opens no file, by path or otherwise, so nothing it does can reach outside
 * the helper's process: no copy is written, no journal or WAL is created anywhere. Titles are kept only for memos in
 * `scope`: a memo of the named folder, or, with every folder, any memo (a folder's or none).
 */
func readStore(_ layout: Layout, job: String, scope: Scope, flags: [String: [String]]) throws -> Store {
	// One consistent view, with no lock: the log, the database, then the log again. Within one log (the same header,
	// so the same salts) frames are only ever appended, so when the second read starts with the first one's header
	// and is no shorter, every page a checkpoint copied into the database while it was read is in that log too, and
	// applying it over the database gives the store as of the second read. A log restarted, truncated or deleted
	// between the reads (a checkpoint by Voice Memos) is read again, up to five times; the last view is used then.
	let dbPath = layout.store + "/CloudRecordings.db"
	var image: [UInt8] = []
	var wal: [UInt8]? = nil
	for _ in 0..<5 {
		let before = try readWhole(dbPath + "-wal", optional: true)
		guard let read = try readWhole(dbPath, optional: false) else { throw ReadError.refused("ENOENT") }
		pause(flags, "store-read")
		let after = try readWhole(dbPath + "-wal", optional: true)
		image = read
		wal = after
		let sameLog: Bool
		switch (before, after) {
		case (nil, _): sameLog = true
		case (let b?, let a?): sameLog = b.count < 32 || (a.count >= b.count && a.count >= 32 && a[0..<32] == b[0..<32])
		case (_?, nil): sameLog = false
		}
		if sameLog { break }
	}
	if let wal = wal { applyWAL(&image, wal) }
	// the header's read and write versions back to 1 (rollback journal): in memory there is no log to look for
	if image.count >= 100 {
		image[18] = 1
		image[19] = 1
	}
	var db: OpaquePointer? = nil
	defer { sqlite3_close(db) }
	guard sqlite3_open_v2(":memory:", &db, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK,
		let memory = sqlite3_malloc64(sqlite3_uint64(max(image.count, 1)))
	else {
		throw ReadError.schema(["error": "the database cannot be read in memory"])
	}
	image.withUnsafeBytes { memory.copyMemory(from: $0.baseAddress!, byteCount: image.count) }
	let flags = UInt32(SQLITE_DESERIALIZE_FREEONCLOSE | SQLITE_DESERIALIZE_READONLY)
	guard
		sqlite3_deserialize(
			db, "main", memory.assumingMemoryBound(to: UInt8.self), sqlite3_int64(image.count),
			sqlite3_int64(max(image.count, 1)), flags) == SQLITE_OK
	else {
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

/** Copy one settled memo's audio to C/export/<job>/<uuid>.<ext> (the job's folder held open); looked at before
 *  and after, removed when it moved. */
func exportOne(_ entry: Entry, into folder: Int32) -> [String: Any] {
	let id = entry.memo.id
	guard let file = entry.file, let before = look(file) else { return ["id": id, "state": "absent"] }
	let target = id + "." + entry.ext
	let src = open(file, O_RDONLY | O_NOFOLLOW)
	guard src >= 0 else { return ["id": id, "state": "absent"] }
	defer { close(src) }
	let dst = createAt(folder, target)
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
		removeAt(folder, target)
		return ["id": id, "state": "unsettled"]
	}
	var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
	CC_SHA256_Final(&digest, &context)
	return ["id": id, "state": "exported", "size": total, "sha256": hex(digest)]
}

// ── screenshots ────────────────────────────────────────────────────────────────────────────────────────

/** Whether the screenshot location setting lets the Desktop be read: unset, or the Desktop's own path in words. */
func locationAllows(_ value: String?, home: String) -> Bool {
	guard var v = value else { return true }
	if v == "~" { v = home } else if v.hasPrefix("~/") { v = home + String(v.dropFirst(1)) }
	if v.count > 1 && v.hasSuffix("/") { v.removeLast() }
	return v == home + "/Desktop"
}

/** Whether the open file carries macOS's screenshot mark, a property list whose one value is true. */
func markedAsScreenshot(_ fd: Int32) -> Bool {
	let size = fgetxattr(fd, SCREENSHOT_MARK, nil, 0, 0, 0)
	guard size > 0, size <= 4096 else { return false }
	var bytes = [UInt8](repeating: 0, count: size)
	guard fgetxattr(fd, SCREENSHOT_MARK, &bytes, size, 0, 0) == size,
		let value = try? PropertyListSerialization.propertyList(from: Data(bytes), options: [], format: nil)
	else { return false }
	return CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID() && (value as? Bool) == true
}

/** Whether the first bytes are a PNG's, a JPEG's, a HEIC's or a TIFF's. */
func isImage(_ fd: Int32) -> Bool {
	var head = [UInt8](repeating: 0, count: 16)
	guard pread(fd, &head, 16, 0) == 16 else { return false }
	if head.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { return true }
	if head.starts(with: [0xFF, 0xD8, 0xFF]) { return true }
	if head.starts(with: [0x49, 0x49, 0x2A, 0x00]) || head.starts(with: [0x4D, 0x4D, 0x00, 0x2A]) { return true }
	let ftyp = String(bytes: head[4..<8], encoding: .ascii)
	let brand = String(bytes: head[8..<12], encoding: .ascii) ?? ""
	return ftyp == "ftyp" && ["heic", "heix", "hevc", "hevx", "mif1", "msf1"].contains(brand)
}

let SF_DATALESS_FLAG: UInt32 = 0x4000_0000

/** The names at the top level of an open folder, read through its handle, never by path. */
func names(of dirfd: Int32) -> [String] {
	let copy = dup(dirfd)
	guard copy >= 0, let dir = fdopendir(copy) else {
		if copy >= 0 { close(copy) }
		return []
	}
	defer { closedir(dir) }
	// a duplicated handle shares the folder's read position: start from the first entry whatever read it before
	rewinddir(dir)
	var found: [String] = []
	while let entry = readdir(dir) {
		let name = withUnsafePointer(to: entry.pointee.d_name) {
			$0.withMemoryRebound(to: CChar.self, capacity: Int(MAXNAMLEN) + 1) { String(cString: $0) }
		}
		found.append(name)
	}
	return found.sorted()
}

/** Copy the open file whole to a new file `target` in a folder held open, its sha256 taken as it goes; nil when it
 *  moved or failed. */
func copyOpen(_ src: Int32, into folder: Int32, _ target: String, expect: stat) -> (Int64, String)? {
	let dst = createAt(folder, target)
	guard dst >= 0 else { return nil }
	var context = CC_SHA256_CTX()
	CC_SHA256_Init(&context)
	var buffer = [UInt8](repeating: 0, count: 1 << 16)
	var total: Int64 = 0
	var offset: off_t = 0
	var ok = true
	while true {
		let n = pread(src, &buffer, buffer.count, offset)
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
		offset += off_t(n)
	}
	if ok && fsync(dst) != 0 { ok = false }
	close(dst)
	var after = stat()
	let same =
		fstat(src, &after) == 0 && after.st_size == expect.st_size
		&& after.st_mtimespec.tv_sec == expect.st_mtimespec.tv_sec
		&& after.st_mtimespec.tv_nsec == expect.st_mtimespec.tv_nsec
	guard ok, same, total == Int64(expect.st_size) else {
		removeAt(folder, target)
		return nil
	}
	var digest = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
	CC_SHA256_Final(&digest, &context)
	return (total, hex(digest))
}

func screenshots(_ request: Request, _ layout: Layout) -> [String: Any] {
	guard let from = request.from, let to = request.to else { return base(request, "bad-argument") }
	// the window first: nothing is opened for a call outside it
	let clock = now()
	let a = from.timeIntervalSince1970
	let b = to.timeIntervalSince1970
	guard b > a, b - a <= WINDOW_MAX, a >= clock - LOOKBACK, b <= clock + AHEAD else {
		return base(request, "window-out-of-bounds")
	}
	// the setting, only to refuse, compared as text: its path is never opened
	guard locationAllows(screenshotLocation(request.flags), home: layout.root) else {
		return base(request, "source-out-of-bounds")
	}
	// the Desktop, opened once by handle from the home's, never through a link
	let homefd = open(layout.root, O_RDONLY | O_DIRECTORY)
	guard homefd >= 0 else { return base(request, "source-out-of-bounds") }
	let deskfd = openat(homefd, "Desktop", O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
	close(homefd)
	guard deskfd >= 0 else { return base(request, "source-out-of-bounds") }
	defer { close(deskfd) }
	var desk = stat()
	guard fstat(deskfd, &desk) == 0, (desk.st_mode & S_IFMT) == S_IFDIR, desk.st_uid == getuid() else {
		return base(request, "source-out-of-bounds")
	}
	pause(request.flags, "desktop-opened")

	var skipped: [String: Int] = [:]
	var copied: [[String: Any]] = []
	var jobFolder: Int32? = nil
	defer { if let f = jobFolder { close(f) } }
	let job = request.job ?? ""
	for name in names(of: deskfd) where !name.hasPrefix(".") {
		// a look at the entry itself (never through a link): not a regular file, or one iCloud has not downloaded
		// (opening it would fetch it over the network), is passed over before it is opened
		var entry = stat()
		guard fstatat(deskfd, name, &entry, AT_SYMLINK_NOFOLLOW) == 0, (entry.st_mode & S_IFMT) == S_IFREG else {
			skipped["not-a-plain-file", default: 0] += 1
			continue
		}
		if entry.st_flags & SF_DATALESS_FLAG != 0 {
			skipped["not-downloaded", default: 0] += 1
			continue
		}
		pause(request.flags, "file-checked")
		let fd = openat(deskfd, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
		guard fd >= 0 else {
			skipped["not-a-plain-file", default: 0] += 1
			continue
		}
		defer { close(fd) }
		var st = stat()
		guard fstat(fd, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, st.st_nlink == 1,
			st.st_dev == entry.st_dev, st.st_ino == entry.st_ino, st.st_flags & SF_DATALESS_FLAG == 0
		else {
			skipped["not-a-plain-file", default: 0] += 1
			continue
		}
		let born = Double(st.st_birthtimespec.tv_sec) + Double(st.st_birthtimespec.tv_nsec) / 1e9
		guard born >= a, born <= b else {
			skipped["outside-window", default: 0] += 1
			continue
		}
		guard markedAsScreenshot(fd) else {
			skipped["not-a-screenshot", default: 0] += 1
			continue
		}
		guard Int64(st.st_size) < MAX_IMAGE, isImage(fd) else {
			skipped["not-an-image", default: 0] += 1
			continue
		}
		if request.skip.contains(name) {
			skipped["skipped", default: 0] += 1
			continue
		}
		if jobFolder == nil {
			removeAt(HELD.export, job)
			jobFolder = subfolder(HELD.export, job)
			pause(request.flags, "job-folder-made")
		}
		guard let folder = jobFolder, let (size, sha) = copyOpen(fd, into: folder, name, expect: st) else {
			skipped["moved", default: 0] += 1
			continue
		}
		copied.append([
			"name": name, "size": size, "sha256": sha,
			"born": ISO.string(from: Date(timeIntervalSince1970: born.rounded(.down))),
		])
	}
	var r = base(request, "ok")
	r["window"] = ["from": ISO.string(from: from), "to": ISO.string(from: to)]
	r["copied"] = copied
	r["skipped"] = skipped
	return r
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
		store = try readStore(layout, job: request.job ?? "", scope: scope, flags: request.flags)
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
		var jobFolder: Int32? = nil
		defer { if let f = jobFolder { close(f) } }
		let job = request.job ?? ""
		var folderTried = false
		for id in request.ids {
			guard let entry = set[id] else {
				results.append(["id": id, "state": "out-of-scope"])
				continue
			}
			guard entry.state == "settled" else {
				results.append(["id": id, "state": entry.state])
				continue
			}
			if !folderTried {
				folderTried = true
				removeAt(HELD.export, job)
				jobFolder = subfolder(HELD.export, job)
				pause(request.flags, "job-folder-made")
			}
			results.append(jobFolder.map { exportOne(entry, into: $0) } ?? ["id": id, "state": "unsettled"])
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
		// written too, when the job is a job id and C is there to hold it; nothing else is opened or made
		if let job = parsedJob, let c = openC(root, create: false) {
			if let run = subfolder(c, "run", create: false), plantedUnder(run, "run") == nil {
				_ = answer(run, job, object)
				close(run)
			}
			close(c)
		}
		return 2
	}
	if request.verb == "version" {
		printJSON(version())
		return 0
	}
	if EXTRA_VERBS.contains(request.verb) { return runExtraVerb(request.verb, home: home) }
	let job = request.job ?? ""

	// C and the three folders the helper writes through: real folders of this user, never links, held open
	let notAFolder = { (rel: String) -> Int32 in
		printJSON(base(request, "staging-not-a-folder").merging(["where": rel]) { a, _ in a })
		return 3
	}
	guard let c = openC(root, create: true) else { return notAFolder(".") }
	guard let run = subfolder(c, "run") else { return notAFolder("run") }
	guard let tmp = subfolder(c, "tmp") else { return notAFolder("tmp") }
	guard let export = subfolder(c, "export") else { return notAFolder("export") }
	HELD = Dirs(c: c, run: run, tmp: tmp, export: export)
	pause(request.flags, "folders-held")
	if let planted = plantedUnder(HELD.run, "run") {
		printJSON(base(request, "staging-not-a-folder").merging(["where": planted]) { a, _ in a })
		return 3
	}
	if let planted = plantedUnder(HELD.tmp, "tmp") ?? plantedUnder(HELD.export, "export") {
		let object = base(request, "staging-not-a-folder").merging(["where": planted]) { a, _ in a }
		if !answer(HELD.run, job, object) {
			printJSON(object)
			return 3
		}
		return 0
	}
	// what an earlier build left in tmp/ (its database copy held every title) goes first; this one writes none
	for name in names(of: HELD.tmp) where name != "." && name != ".." { removeAt(HELD.tmp, name) }
	let object = request.verb == "screenshots" ? screenshots(request, layout) : handle(request, layout)
	pause(request.flags, "answering")
	if !answer(HELD.run, job, object) {
		var safe = base(request, "staging-not-a-folder")
		safe["where"] = "run"
		printJSON(safe)
		return 3
	}
	return 0
}

exit(main())
