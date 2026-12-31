# Household Todos Chrome extension

This folder is a Manifest V3 Chrome extension for the shared household todo list. It talks to the same Supabase project as the website, so a todo you add here shows up for everyone in the household.

The popup can:

- Sign in with email and password
- Add a todo, with an optional due date (press Enter to add)
- Show open todos, with **Overdue** and **Due today** marks and a category label
- Mark a todo done, or delete it
- Open the full website

Sign-up, password reset, and household setup stay on the website. Magic links cannot redirect back into an extension popup, so the popup does not offer them.

The live site is [https://todo-app-blush-three-89.vercel.app](https://todo-app-blush-three-89.vercel.app).

## Install

1. Clone this repository, or download the ZIP from GitHub and unzip it.
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked**.
5. Select the `extension` folder (the folder that contains `manifest.json`, not the repository root).
6. Pin **Household Todos** from the puzzle-piece menu if you want the icon on the toolbar.
7. Click the icon, then sign in with the same email and password you use on the website.

If you are signed in but not in a household yet, the popup will ask you to finish setup on the website.

## Update after pulling new changes

1. Pull or download the latest repository files.
2. Open `chrome://extensions`.
3. Find **Household Todos** and click the **Reload** button (the circular arrow).
4. Open the popup again.

You do not need to remove the extension first. Reload is enough after the files on disk have changed.

## How it fits together

```mermaid
flowchart LR
  Popup["Chrome popup<br/>popup.html / popup.js"]
  Storage["chrome.storage.local<br/>saved sign-in session"]
  Supabase["Supabase<br/>Auth and todos"]
  Api["Vercel /api/categorize"]
  Gemini["Gemini API"]
  Site["Website"]

  Popup -->|"read and write session"| Storage
  Popup -->|"sign in, household, todos"| Supabase
  Popup -->|"POST with Bearer token"| Api
  Api -->|"verify token"| Supabase
  Api --> Gemini
  Popup -->|"sign-up, reset, household setup"| Site
```

The popup saves a keyword category immediately, then asks `/api/categorize` for a Gemini category. If that call fails, the keyword category stays. A category picked by hand on the website is not overwritten.

## Permissions

The extension asks only for:

- `storage`, so the sign-in session survives closing the popup
- access to the Supabase host and the production Vercel host

It does not read other websites, and it does not load remote scripts. Manifest V3 forbids that, so `@supabase/supabase-js` version 2.121.0 (UMD build from the npm package, `dist/umd/supabase.js`) is stored in `vendor/`. The MIT license for that library is in `vendor/LICENSE.supabase`.

## Files

| File | What it is |
| --- | --- |
| `manifest.json` | Name, icons, popup, and permissions. |
| `popup.html` | Sign-in, household reminder, and the open-todo list. |
| `popup.css` | Popup look, matching the website colors. |
| `popup.js` | Sign-in, todos, due dates, and categories. |
| `vendor/supabase.js` | Vendored supabase-js 2.121.0 UMD build. |
| `icons/` | Toolbar icons at 16, 48, and 128 pixels. |

## Limits

- The popup lists open todos only. Completed items stay on the website until someone clears them there.
- Category changes, due-date edits, filters, and invites stay on the website.
- Gemini categorization from the popup needs the CORS change in `api/categorize.js` to be deployed. Until then, new todos keep the keyword category.
- Closing the popup immediately after adding a todo can skip the Gemini update. The keyword category is already saved.
