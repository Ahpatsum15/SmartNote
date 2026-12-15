# Installing SmartNote on Your iPad

SmartNote can be installed on your iPad in **two ways**:

1. **Native iPadOS App (`.app` via Xcode + Capacitor)** — Recommended for full native `UIPencilInteraction` (**Apple Pencil Double-Tap**, **Apple Pencil Pro Squeeze**), native iPadOS Share Sheet (*Save to Files, AirDrop, Zotero, GoodNotes*), ProMotion 120Hz unlock, and 100% standalone offline operation.
2. **Instant iPad Safari Home Screen App (PWA)** — Installable wirelessly in 10 seconds directly from Safari (*Share → Add to Home Screen*), supporting 240Hz coalesced Apple Pencil ink, Draw-and-Hold shape snapping, Scratch-to-Erase, and 2-Finger Undo / 3-Finger Redo.

---

## Option 1: Native iPadOS App (Xcode)

The repository already contains the pre-configured Xcode project in `ios/App/App.xcodeproj` alongside the native Swift Apple Pencil bridge (`plugins/smartnote-pencil/ios/Sources/SmartNotePencilPlugin/SmartNotePencilPlugin.swift`).

### Prerequisites
- A Mac with **Xcode 15+** installed
- Your iPad connected via USB-C (or paired wirelessly in Xcode)
- An Apple ID (a free Personal Team Apple ID works for installing directly onto your own iPad)

### Steps
1. Install dependencies, build the web studio, and sync into the Xcode target:
   ```bash
   npm install
   npm run ios:sync
   ```
2. Open the Xcode project:
   ```bash
   npm run ios:open
   # (or open ios/App/App.xcodeproj directly in Xcode)
   ```
3. In Xcode:
   - Click **App** in the left navigator → **Signing & Capabilities**.
   - Check **Automatically manage signing** and select your **Team** (your Apple ID).
   - If your free Apple ID requires a unique Bundle Identifier, append your initials to `com.smartnote.research` (e.g. `com.smartnote.research.yourname`).
   - Enable **Developer Mode** on your iPad if prompted (*Settings → Privacy & Security → Developer Mode*).
   - Select your **iPad** in the top device picker and press **Run (`⌘R`)**.
4. **Standalone AI on iPad (Optional):**
   - Once SmartNote launches on your iPad, tap the **Settings (`⚙`)** button on the Pencil Toolbelt and enter your **Gemini API Key** (stored locally on your iPad) to enable offline/standalone **Handwriting → LaTeX OCR** and **Semantic Vector Search**.
   - Direct **arXiv ID** (`2305.14314`) and **Crossref DOI** (`10.1038/...`) citation lookups work automatically without an API key.

---

## Option 2: Wireless iPad Safari App (No Mac Required)

1. Start SmartNote on any machine on your Wi-Fi network:
   ```bash
   npm run dev
   ```
2. Click **Install on iPad (App / PWA)** in the bottom-left sidebar and scan the QR code with your iPad Camera to open it in **Safari**.
3. Tap **Share → Add to Home Screen**. SmartNote installs to your iPad Dock/Home Screen with its app icon, launches full-screen without browser chrome, and persists your notes, inline sketches, citations, and PDFs locally in `IndexedDB`.

---

## Apple Pencil Gestures Supported

| Gesture | Action |
| :--- | :--- |
| **Double-Tap Barrel** *(Pencil 2 / Pro, Native App)* | Toggles current tool ↔ **Eraser** (or follows your iPadOS *Settings → Apple Pencil* preference; customizable in `⚙` Pencil Settings) |
| **Squeeze Barrel** *(Apple Pencil Pro, Native App)* | Summons the floating **Apple Pencil Quick Palette** directly under your hover tip |
| **Hover Above Glass** *(iPad Pro / Air M2+)* | Live nib diameter & color / eraser radius preview ring |
| **Draw & Hold (~0.4s)** | Snaps hand-drawn lines (with 0°/90° axis snap), rectangles, circles, ellipses, triangles, and polylines into crisp vector shapes |
| **Scratch-Out (Zig-Zag)** | Rapidly scribble back-and-forth over handwritten ink to erase covered strokes without switching tools |
| **2-Finger Tap on Sketch** | **Undo** last stroke |
| **3-Finger Tap on Sketch** | **Redo** stroke |
| **Smart Palm Rejection** | Automatically locks drawing to Apple Pencil on first Pencil contact so fingers smoothly scroll the unified Bear sheet |
| **Tap Open Paper Tail with Pencil** | Appends a new inline sketch canvas at the bottom of the note immediately |
