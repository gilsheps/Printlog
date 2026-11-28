# PrintLog – Privacy Policy

_Last updated: November 28, 2026_

PrintLog is an app for keeping a library of 3D-print files (STL / 3MF) and a log of prints from Bambu Lab printers. It is available for desktop (macOS / Windows) and for Android. This policy covers both.

## What PrintLog accesses

- **Your models folder** – the folder you choose. PrintLog reads the files to show previews and stores its own data (tags, notes, print log, thumbnails) in a hidden `.shelf` folder inside it.
- **Your Bambu Lab account (optional)** – if you sign in, PrintLog reads your printers and print history from Bambu Lab. Your password is never stored; only the access token Bambu returns, encrypted with your operating system's keychain.
- **Your Google Drive (optional, desktop only)** – if you connect Google Drive, PrintLog uses the `drive.file` permission, which only gives it access to files **it created itself**. It creates a folder named "PrintLog Archive", uploads files you choose to archive, and downloads them again when you open or restore them. It cannot see or change any other file in your Drive.

## PrintLog for Android

- **Bambu Lab account** – you sign in to Bambu Lab directly from the app. Your email, password or verification code go only to Bambu Lab's servers. The access token Bambu returns is stored on your device, encrypted with a key kept in the Android Keystore.
- **Print history and models** – your printers, print history, cover images and 3D models are downloaded from Bambu Lab and kept in the app's private storage on your device.
- **Files you open** – STL / 3MF files you pick, or share to PrintLog from another app, are copied into the app's private storage. The app asks for no storage permission.
- **Network** – the app talks to Bambu Lab's servers, and loads its font from Google Fonts. It runs only while it is open; nothing runs in the background.
- **Deleting your data** – uninstalling the app, or clearing its storage in Android settings, removes everything it stored. There is no PrintLog account and nothing is kept anywhere else.

## What PrintLog does not do

- It has no servers of its own. Nothing is sent to the developer.
- It does not collect analytics, sell, share or transfer any data.
- Data from Google APIs is used only to provide the archive feature described above, in line with the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## Removing access

- Google Drive: Settings → "התנתק" in PrintLog, or remove PrintLog at <https://myaccount.google.com/permissions>.
- Bambu Lab: Settings → "התנתק" in PrintLog.
- Uninstalling PrintLog removes its settings. On desktop, your models folder and archived files stay yours.

## Contact

Gil Sheps – 3dsheps@gmail.com
