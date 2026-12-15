import Foundation
import UIKit
import WebKit
import Capacitor

/// Native Apple Pencil bridge for SmartNote.
///
/// * Forwards Apple Pencil (2nd gen / Pro / USB-C with hover) **double-tap** and
///   Apple Pencil Pro **squeeze** gestures to JavaScript via `UIPencilInteraction`
///   (these gestures are not exposed to web content at all, so a native bridge is
///   the only way to support them).
/// * Exposes the user's system-wide Pencil preferences
///   (Settings › Apple Pencil) so the web layer can honour them.
/// * Applies a few WKWebView tweaks that remove touch-delivery latency for
///   stylus input.
@objc(SmartNotePencilPlugin)
public class SmartNotePencilPlugin: CAPPlugin, CAPBridgedPlugin, UIPencilInteractionDelegate {
    public let identifier = "SmartNotePencilPlugin"
    public let jsName = "SmartNotePencil"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setEnabled", returnType: CAPPluginReturnPromise)
    ]

    private var pencilInteraction: UIPencilInteraction?
    private var lastTapTimestamp: TimeInterval = 0

    override public func load() {
        DispatchQueue.main.async { [weak self] in
            self?.attach()
        }
    }

    // MARK: - Setup

    private func attach() {
        guard pencilInteraction == nil, let webView = bridge?.webView else { return }

        let interaction = UIPencilInteraction()
        interaction.delegate = self
        interaction.isEnabled = true
        webView.addInteraction(interaction)
        pencilInteraction = interaction

        // Latency tuning: never hold back touches while UIKit decides whether the
        // outer scroll view should scroll. All scrolling happens inside the web
        // content (overflow containers), so this is safe.
        webView.scrollView.delaysContentTouches = false
        webView.scrollView.canCancelContentTouches = true
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsLinkPreview = false
    }

    // MARK: - JS API

    @objc func getInfo(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var info: [String: Any] = [
                "available": true,
                "preferredTapAction": Self.actionName(UIPencilInteraction.preferredTapAction.rawValue),
                "prefersPencilOnlyDrawing": UIPencilInteraction.prefersPencilOnlyDrawing
            ]
            if #available(iOS 17.5, *) {
                info["preferredSqueezeAction"] = Self.actionName(UIPencilInteraction.preferredSqueezeAction.rawValue)
                info["prefersHoverToolPreview"] = UIPencilInteraction.prefersHoverToolPreview
            } else {
                info["preferredSqueezeAction"] = "ignore"
                info["prefersHoverToolPreview"] = false
            }
            call.resolve(info)
        }
    }

    @objc func setEnabled(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? true
        DispatchQueue.main.async { [weak self] in
            self?.pencilInteraction?.isEnabled = enabled
            call.resolve()
        }
    }

    // MARK: - UIPencilInteractionDelegate (iOS 12.1 – 17.4)

    public func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        emitTap(location: nil)
    }

    // MARK: - UIPencilInteractionDelegate (iOS 17.5+, Apple Pencil Pro aware)

    @available(iOS 17.5, *)
    public func pencilInteraction(_ interaction: UIPencilInteraction,
                                  didReceiveTap tap: UIPencilInteraction.Tap) {
        emitTap(location: tap.hoverPose?.location)
    }

    @available(iOS 17.5, *)
    public func pencilInteraction(_ interaction: UIPencilInteraction,
                                  didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        // Only report the completed squeeze, like Apple's own apps do.
        guard squeeze.phase == .ended else { return }
        var data: [String: Any] = [
            "preferredAction": Self.actionName(UIPencilInteraction.preferredSqueezeAction.rawValue)
        ]
        if let pose = squeeze.hoverPose {
            data["x"] = pose.location.x
            data["y"] = pose.location.y
            data["zOffset"] = pose.zOffset
        }
        notifyListeners("pencilSqueeze", data: data)
    }

    // MARK: - Helpers

    private func emitTap(location: CGPoint?) {
        // Guard against the system delivering both the legacy and the modern
        // delegate callback for the same physical tap.
        let now = Date().timeIntervalSince1970
        if now - lastTapTimestamp < 0.12 { return }
        lastTapTimestamp = now

        var data: [String: Any] = [
            "preferredAction": Self.actionName(UIPencilInteraction.preferredTapAction.rawValue)
        ]
        if let location = location {
            data["x"] = location.x
            data["y"] = location.y
        }
        notifyListeners("pencilTap", data: data)
    }

    /// Maps `UIPencilPreferredAction` raw values to stable strings. Raw values are
    /// used so the file compiles regardless of the deployment target.
    private static func actionName(_ raw: Int) -> String {
        switch raw {
        case 0: return "ignore"
        case 1: return "switchEraser"
        case 2: return "switchPrevious"
        case 3: return "showColorPalette"
        case 4: return "showInkAttributes"
        case 5: return "showContextualPalette"
        case 6: return "runSystemShortcut"
        default: return "switchEraser"
        }
    }
}
