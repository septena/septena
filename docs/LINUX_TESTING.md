# Linux desktop tester checklist

Issue #806, part of #773 (ADR 0062). Linux is a public beta download since 2026-12-16 (#1783).

## Where the packages come from

- **Released builds:** `https://septena.app/linux/download/<deb|rpm|tar.gz|appimage>`, or the GitHub releases: `linux-latest` (always the
  newest, fixed names `septena-linux-x86_64.{deb,rpm,tar.gz,AppImage}`) and `linux-v<version>` (one per version,
  with `SHA256SUMS`). How they are made: `docs/RELEASING-LINUX.md`.
- **Arch (and Omarchy):** `yay -S septena-bin` from the AUR. It installs the release tar.gz to `/opt/septena`,
  with `septena` on the PATH, the menu entry and the icon. It pulls `libsecret` (`secret-tool`) and `xdg-utils`.
- **A pull request build:** the `Linux x64` job of `.github/workflows/desktop.yml` (the reusable
  `linux-build.yml`) uploads the artifact `septena-linux-x64-live` (14 days).

A build holds:

- `septena_<version>-1_amd64.deb` for Debian and Ubuntu.
- `septena-<version>-1.x86_64.rpm` for Fedora.
- The portable tar.gz (`septena-linux-x64.tar.gz` in the artifact): the app image with its own Java runtime and
  the shared core library.
- The AppImage, one file for any distro (#1342). CI builds it with a pinned appimagetool and runtime, each checked
  by SHA-256. A Flatpak is not built.
- In the artifact, `README.txt`, `source-commit.txt`, `core-version.txt`: the exact commit and shared core version.
  A release names both in its notes. Note both in every test report.

The packages depend on `secret-tool` (Debian `libsecret-tools`, Fedora and Arch `libsecret`) and `xdg-open`
(`xdg-utils`). The portable image and the AppImage have no package manager to pull them: install them first.

Write each step as pass or fail. Keep task text, approval codes and tokens out of the report.

## 1. Install

1. Debian or Ubuntu: `sudo apt install ./septena_*.deb`. Fedora: `sudo dnf install ./septena-*.rpm`. Arch:
   `yay -S septena-bin`.
2. The package manager pulls `libsecret-tools` (or `libsecret`) and `xdg-utils`. Expected on Omarchy: sign-in works with
   no extra package (gnome-keyring and libsecret are in its base). Check `which secret-tool xdg-open`.
3. Septena is in the Office menu group of the launcher, with the Septena icon.

## 2. Launch, icon and window class

1. Open Septena from the launcher. The window shows the sign-in screen.
2. The dock or taskbar shows the Septena icon, grouped under one entry, not a generic Java icon.
3. Run `xprop WM_CLASS` and click the window. Expected: `WM_CLASS(STRING) = "Septena", "Septena"`. On GNOME
   Wayland, run `xprop` against the window through XWayland, or read the window class in Looking Glass
   (`Alt+F2`, `lg`, Windows tab). Record what you see.
4. Pin Septena to the dock, close it, open it from the dock: one icon, no duplicate.

## 2a. AppImage

1. `chmod +x Septena-x86_64.AppImage`, then run it. The window shows the sign-in screen. If the system has no
   FUSE 2 (`libfuse2` on Ubuntu 24.04), run `./Septena-x86_64.AppImage --appimage-extract-and-run`. Record which
   way it started.
2. `secret-tool` and `xdg-open` must be on the PATH (the AppImage does not bundle them). Check sign-in and Terms.
3. The taskbar shows the Septena icon, not a generic Java icon, grouped under one entry.
4. Window class. On X11, run `xprop WM_CLASS` and click the window. Expected: `"Septena", "Septena"`. On Wayland
   (only a real machine can confirm this), read the window class in Looking Glass (`Alt+F2`, `lg`, Windows tab)
   or run `xprop` against the window through XWayland. Record the value. If it is not `Septena`, the desktop
   entry does not match the window and the dock groups it wrong.
5. Optional: an AppImage launcher (AppImageLauncher, Gear Lever) adds the menu entry. It lands in Office, with
   the Septena icon.

## 3. Scaling (Wayland and X11)

Run the app once in a Wayland session and once in an X11 session. At 100%, 150% and 200% scale, check that
text, task rows and the sign-in QR code are sharp and not clipped or doubled in size.

## 4. Keyring unlock

1. Sign in on a session with GNOME Keyring or KWallet. The first sign-in may ask to unlock the keyring: unlock it.
2. Quit Septena and open it again. The account opens with no new sign-in.
3. Lock the keyring, open Septena. Expected: the keyring asks to unlock, or Septena shows its keyring message. It
   never shows a blank window.
4. On a session with no Secret Service (remove `libsecret-tools`), Septena shows its keyring message with the
   install hint and does not crash.

## 5. Links

Choose Terms or Privacy on the sign-in screen. The default browser opens (`xdg-open`).

## 6. Offline reopen

Add a task, turn the network off, quit and open Septena. The task is still there and the sync line says Offline.
Turn the network on: the line says Synced and the task reaches another device.

## 7. Uninstall

1. Debian or Ubuntu: `sudo apt remove septena`. Fedora: `sudo dnf remove septena`. Arch: `yay -R septena-bin`.
2. The launcher entry and the icon disappear. The data in `$XDG_DATA_HOME/septena` and the keyring item stay,
   so a reinstall signs in again with no sync from zero.
