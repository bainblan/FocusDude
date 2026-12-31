// Prints the window in front, and every window on screen from front to back, as JSON.
// It only reads the window list, which macOS allows once FocusDude has the Screen Recording permission. get-windows checks
// that permission by starting to record the screen, which newer versions of macOS interrupt with a question of their own.
import AppKit

func describe(_ window: [String: Any]) -> [String: Any]? {
	guard
		let pid = window[kCGWindowOwnerPID as String] as? pid_t,
		let id = window[kCGWindowNumber as String] as? Int,
		let box = window[kCGWindowBounds as String] as? NSDictionary,
		let bounds = CGRect(dictionaryRepresentation: box as CFDictionary),
		// Browsers keep invisible windows around, and tiny ones for things like link addresses.
		(window[kCGWindowAlpha as String] as? Double ?? 1) > 0, bounds.width >= 50, bounds.height >= 50,
		let app = NSRunningApplication(processIdentifier: pid)
	else { return nil }
	// Safari's pop-out player belongs to a helper app.
	let isPopOut = app.bundleIdentifier == "com.apple.PIPAgent"
	// Leaves out the Dock, the menu bar and other parts of macOS.
	guard isPopOut || app.activationPolicy == .regular || app.isActive else { return nil }
	return [
		"id": id,
		"title": isPopOut ? "Picture in Picture" : window[kCGWindowName as String] as? String ?? "",
		"layer": window[kCGWindowLayer as String] as? Int ?? 0,
		"bounds": ["x": bounds.minX, "y": bounds.minY, "width": bounds.width, "height": bounds.height],
		"owner": owner(app, name: window[kCGWindowOwnerName as String] as? String),
	]
}

func owner(_ app: NSRunningApplication, name: String? = nil) -> [String: Any] {
	["name": name ?? app.localizedName ?? "", "processId": app.processIdentifier, "path": app.bundleURL?.path ?? ""]
}

let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let open = list.compactMap(describe)
var result: [String: Any] = ["open": open]
if let front = NSWorkspace.shared.frontmostApplication {
	let its = open.filter { ($0["owner"] as? [String: Any])?["processId"] as? pid_t == front.processIdentifier }
	// Floating windows, such as a pop-out player, come first in the list but aren't the one being used.
	// An app with no windows open is still the one in use.
	let nothing: [String: Any] = ["id": 0, "title": "", "bounds": ["x": 0, "y": 0, "width": 0, "height": 0], "owner": owner(front)]
	let used: [String: Any] = its.first(where: { ($0["layer"] as? Int) == 0 }) ?? its.first ?? nothing
	result["active"] = used
}
print(String(decoding: try JSONSerialization.data(withJSONObject: result), as: UTF8.self))
