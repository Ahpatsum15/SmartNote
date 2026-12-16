# Installing SmartNote on Your iPad (Linux / Windows — No Mac Required)

You do **not** need a Mac to install and run SmartNote as a full-screen offline app on your iPad. First, here is **why the regular Wi-Fi LAN method failed earlier**, followed by **3 Mac-free solutions** now built directly into SmartNote.

---

## Why Same-Wi-Fi LAN Failed Earlier

1. **The `localhost` QR Code Bug (Fixed):** When opening `http://localhost:3000` on your Linux PC, the old QR code encoded `http://localhost:3000`—which told your iPad to connect to *itself* instead of your PC's Wi-Fi IP (`192.168.x.x`).
2. **Linux Firewall & Router Isolation:** Linux firewalls (`ufw` / `firewalld`) block incoming TCP port `3000` by default, and many Wi-Fi routers isolate wireless tablets from wired/wireless PCs.
3. **iPadOS Safari Requires HTTPS for Offline Apps:** Even if `http://192.168.x.x:3000` loads, iPad Safari disables PWA Service Workers over plain `http://`, meaning the app breaks the moment your PC turns off.

All three problems are solved by the methods below.

---

## Solution 1 (Fastest — < 1s Load Time from Linux): 1-Command Unthrottled HTTPS Tunnel

We built a **speed-verified, Gzip-compressed HTTPS tunnel** (`srv.us` / `serveo.net` over OpenSSH with automatic throughput verification) directly into SmartNote. Unlike `trycloudflare.com` (DNS `ENOTFOUND` on campus networks) or `localhost.run` (bandwidth-throttled free tier), `server.ts` verifies a live 128 KB transfer in `< 4.5s` and serves code-split Gzipped assets (~85 KB initial JS) so SmartNote opens on your iPad in under a second.

1. In your Linux terminal, run:
   ```bash
   npm run ipad
   ```
2. Within ~3 seconds, SmartNote speed-tests the public HTTPS URL and prints a scannable **QR code** and `https://xxxx.srv.us` link (or click **Install on iPad (No Mac) → Generate Instant HTTPS iPad Link** inside the browser).
3. Point your **iPad Camera** at the QR code to open it in **Safari**.
4. Tap **Share → Add to Home Screen**.
5. Launch **SmartNote** from your iPad Home Screen!
   - Because it installed over **HTTPS**, all app code, KaTeX math fonts, and the PDF engine are permanently cached on your iPad.
   - **You can now press `Ctrl+C` and turn off your Linux PC**—SmartNote continues working full-screen offline on your iPad!
   - Open **Pencil Settings (`⚙`)** on your iPad and paste a Gemini API key if you want offline/standalone **Ink → LaTeX OCR**.

---

## Solution 2 (Permanent Cloud URL — Always Up-to-Date): Free GitHub Pages Hosting

Want a permanent `https://<your-username>.github.io/<repo>/` address so you never have to run your Linux PC at all?

1. Push this repository to GitHub. The workflow [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml) automatically builds SmartNote and publishes it to the **`gh-pages`** branch (and supports **GitHub Actions** Pages mode too).
2. **One-time 5-second GitHub toggle:** On GitHub, open **https://github.com/Ahpatsum15/SmartNote/settings/pages** and set **Source: Deploy from a branch → Branch: `gh-pages` (`/ (root)`) → Save** *(or set **Source: GitHub Actions**)*—GitHub blocks automated tokens from turning Pages on for the very first time without this single click.
3. Open `https://ahpatsum15.github.io/SmartNote/` in iPad Safari → **Share → Add to Home Screen**.

---

## Solution 3 (True Native `.ipa` App Without a Mac): GitHub Cloud Xcode Build + Linux Sideload

If you want the **compiled native iPadOS `.ipa` binary** (which unlocks Apple's native Swift `UIPencilInteraction` for **Apple Pencil barrel Double-Tap** and **Apple Pencil Pro Squeeze**), GitHub's cloud will compile the Xcode project for you for free—no Mac required:

1. Push this repository to GitHub.
2. Open the **Actions** tab on GitHub → **Build Native iPad App (.ipa) — No Mac Required** ([`.github/workflows/build-ipad-ipa.yml`](./.github/workflows/build-ipad-ipa.yml)).
   - GitHub spins up a free `macos-15` + Xcode runner, compiles `ios/App/App.xcodeproj` + `SmartNotePencilPlugin.swift`, and packages **`SmartNote-iPad.ipa`**.
3. Download **`SmartNote-iPad-ipa.zip`** from the workflow run's **Artifacts** section on your Linux PC and unzip `SmartNote-iPad.ipa`.
4. **Sideload from Linux using [Impactor (`claration/impactor`)](https://github.com/claration/impactor/releases/latest)** *(do **not** use `NyaMisty/AltServer-Linux` v0.0.5 from 2022—its old `ldid` SHA-1/DERv5 signer is killed instantly on launch by Apple's M2 TXM security monitor on modern iPadOS!)*:
   ```bash
   # 1. Delete the old AltServer-installed SmartNote icon from your iPad first
   # 2. If using an older downloaded SmartNote-iPad.ipa, strip ad-hoc nested signatures:
   bash scripts/clean-ipa.sh /path/to/SmartNote-iPad.ipa

   # 3. Download & launch modern Linux Impactor (Rust rcodesign DERv7 SHA-256 signer):
   curl -L -o Impactor.AppImage https://github.com/claration/impactor/releases/latest/download/Impactor-linux-x86_64.appimage
   chmod +x Impactor.AppImage
   ./Impactor.AppImage
   ```
   Sign in with your Apple ID in Impactor, select your USB-connected iPad, and install `SmartNote-iPad-clean.ipa` (or a freshly built `SmartNote-iPad.ipa`). If prompted on first open, trust your Apple ID under **Settings → General → VPN & Device Management**.

---

## Troubleshooting Direct Local Wi-Fi (Optional)

If you ever specifically want plain local Wi-Fi (`http://192.168.x.x:3000`) without an internet tunnel on Linux, open TCP port `3000` in your Linux firewall:
```bash
# Ubuntu / Debian / Mint (UFW):
sudo ufw allow 3000/tcp

# Fedora / RHEL (firewalld):
sudo firewall-cmd --add-port=3000/tcp
```
*(Note: Prefer `npm run ipad` above so iPad Safari gets HTTPS and caches the app for offline use!)*
