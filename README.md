# Todo app

A shared household todo list for two people. It is built with plain HTML, CSS, and JavaScript, plus one Vercel serverless function. There is no frontend build step.

The live site is [https://todo-app-blush-three-89.vercel.app](https://todo-app-blush-three-89.vercel.app). Todos live in Supabase, so both partners see the same list.

A Chrome extension in the `extension/` folder can sign in, add a todo, and check items off from the toolbar. See [extension/README.md](extension/README.md) for install steps.

## What it does

- Sign in with email and password, a magic link, or a password reset
- Create a household, or join one with an invite code
- Add a todo, optionally with a due date
- Give each new todo a category automatically, then change that category if the guess is wrong
- Mark a todo done or not done
- Delete a todo
- Filter the list: All, Active, or Completed
- Filter or group the list by category
- Show how many items are still left
- Clear every completed item at once
- Keep the list in sync for everyone in the household
- Offer to import an old local-only list from this browser

## Architecture

```mermaid
flowchart LR
  Browser["Browser<br/>HTML / CSS / JS"]
  Vercel["Vercel"]
  Static["Static files<br/>index.html, styles.css, app.js"]
  Api["/api/categorize"]
  Gemini["Gemini API"]
  Supabase["Supabase<br/>Auth, Postgres, Realtime"]

  Browser --> Vercel
  Vercel --> Static
  Browser -->|"POST /api/categorize<br/>Bearer access token"| Api
  Api -->|"verify token"| Supabase
  Api --> Gemini
  Browser -->|"sign in, household, todos"| Supabase
```

The browser talks to Supabase directly for sign-in, households, and todos. Row Level Security allows only members of a household to see that household's rows.

The Gemini API key stays on Vercel. The browser never sees it. `/api/categorize` checks the caller's Supabase access token, then asks Gemini for one of the eight categories.

## Due dates

The date field next to "What needs doing?" is optional. Leave it blank to add a task with no deadline.

- A dated task shows the date in a readable form, such as "Sat, Nov 21, 2026".
- A task that is not done, and whose date is before today, is marked **Overdue**.
- A task that is not done, and whose date is today, is marked **Due today**.
- Finishing a task removes those marks. The date stays, so you can still see when it was due.
- On the task itself, use **Add date** or **Change date** to pick a different day, or **Clear date** to remove it.

## Categories

When you add a todo, the app first guesses a category from keywords: Work, Personal, Shopping, Health, Home, Finance, Errands, or Other. The keyword lists live in `CATEGORY_RULES` in `app.js`. That guess is saved immediately.

Then the page calls `/api/categorize`. If Gemini returns a different category, and nobody has picked one by hand, the todo is updated. If the function fails, the keyword category stays.

- Each todo shows its category as a small colored label.
- Use the **Category** dropdown on the todo to pick a different one. That choice is saved, and later automatic guesses will not replace it.
- The **Category** menu above the list can show one category, or **All categories**. All categories groups the list under each name.

## How the partner joins

1. The household owner signs in and clicks **Invite partner**.
2. Copy the code immediately. It looks like `XXXX-XXXX-XXXX`. It works once, expires in 7 days, and cannot be shown again later. A new code replaces the previous one.
3. The partner opens the same site, creates an account or signs in, then chooses **Join household** and pastes the code.

Each person can belong to only one household.

## Setup

### 1. Supabase Auth URLs

In the Supabase dashboard, open **Authentication → URL Configuration**.

- **Site URL:** `https://todo-app-blush-three-89.vercel.app`
- **Redirect URLs:**
  - `https://todo-app-blush-three-89.vercel.app`
  - `https://todo-app-blush-three-89.vercel.app/**`

The `todo-app-ksardesai-gmailcoms-projects.vercel.app` alias is behind Vercel login, so household members should use the public URL above.

If you also want email links to work on Vercel preview deployments, add:

- `https://*-ksardesai-gmailcoms-projects.vercel.app/**`

Email confirmation is required.

### 2. Email delivery

Supabase's default email sender only delivers to members of the Supabase organization, and only at a low hourly limit. For a partner who is not in that organization, either:

- set up custom SMTP in Supabase, or
- create the second user manually in **Authentication → Users** and mark the email as confirmed.

### 3. Vercel environment variable

The Vercel project already has a sensitive environment variable named `GEMINI_API_KEY` for Production and Preview. Do not put that key in the repo or in browser code.

`/api/categorize` reads `GEMINI_API_KEY` on the server. If Gemini rejects the key, the function returns HTTP 502 with:

`Gemini rejected the API key. Check GEMINI_API_KEY in the Vercel project settings.`

The key is not included in that message. Newer Google AI Studio keys can start with `AQ.` rather than `AIza`. If categorization silently keeps the keyword guess, open the Vercel function logs for `/api/categorize` and look for `gemini_auth` or the 502 response. Confirm the env var is set for the environment you are testing, then redeploy.

### 4. Deploy

Vercel is connected to this GitHub repository. A push to `main` updates production. A pull request gets a preview deployment.

No install or build command is required. Vercel serves the static files and builds `api/categorize.js` as a serverless function.

## Run it locally

The signed-in list needs the network, because it talks to Supabase.

```bash
git clone https://github.com/kds80/todo-app.git
cd todo-app
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Add that origin to the Supabase Redirect URLs if you want email links to return here.

`/api/categorize` runs on Vercel. A plain local file server will still add todos, using the keyword category only.

To run the function locally, use the Vercel CLI (`vercel dev`) and provide `GEMINI_API_KEY` in the local environment. Do not commit that value.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page structure: sign-in, household setup, the list, and the filter bar. |
| `styles.css` | How the page looks, including the layout on a narrow screen. |
| `app.js` | How the page behaves: auth, household, todos, due dates, categories, and live updates. |
| `api/categorize.js` | The Vercel function that checks the caller and asks Gemini for a category. |
| `extension/` | Chrome extension for the same household list. Install steps are in `extension/README.md`. |
| `README.md` | This guide. |

## Old local lists

If this browser still has todos saved under `todos-v1` from the earlier local-only version, the app offers to import them into the household. The old copy is cleared only after the import succeeds.
