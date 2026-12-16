# Recall — private date-based study journal

Recall is a static HTML/CSS/JavaScript app with:
- one Markdown document per study date (all subjects go into that document);
- Pages CMS as the writing interface;
- global full-text search over every daily note;
- automatic revision intervals of 1, 3, 7, 14, 30, 60 and 90 days;
- no subject fields, flashcards, quizzes or recall ratings;
- Supabase Auth + Postgres for private cloud revision state;
- private Supabase Storage for note images;
- GitHub Actions to sync Pages CMS content to Supabase and deploy only the public app shell.

## Important privacy design

Use a **private GitHub repository**. Pages CMS edits Markdown files in that repository. GitHub Actions copies the note text into Supabase using a server-side secret. The deployed GitHub Pages site contains only the app shell, not the Markdown notes. Supabase Row Level Security restricts note reads to the signed-in owner.

Never put the Supabase `service_role` key in `config.js` or any browser code. Only the GitHub Actions secret uses it.

## 1. Create the private GitHub repository

1. Create a new **private** repository named `recall-study-journal`.
2. Upload the contents of this project ZIP to the repository root.
3. Keep the default branch named `main`.
4. In GitHub, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.

## 2. Create the Supabase project

1. Create a Supabase project.
2. Open **SQL Editor** and run all of `supabase/schema.sql`.
3. In **Project Settings → API**, copy the Project URL and the **publishable key** (or legacy anon key).
4. Paste those two values into `config.js`.
5. Do not use the `service_role`/secret key in `config.js`.

Supabase changed the default Data API exposure behaviour in 2026. If the table is not reachable after running the SQL, open **Integrations → Data API** and explicitly expose `public.daily_notes`. Keep RLS enabled. The SQL grants only the authenticated read and revision-column update permissions required by the browser.

## 3. Create your Recall account

1. Open the deployed site after the first GitHub Actions deployment.
2. Choose **Create an account** and use your email and a strong password.
3. Confirm your email if Supabase email confirmation is enabled.
4. Sign in.
5. In Supabase Dashboard → **Authentication → Users**, copy your account's UUID.

## 4. Add GitHub Actions secrets

In your private GitHub repository, open **Settings → Secrets and variables → Actions** and add these repository secrets:

| Secret name | Value |
|---|---|
| `SUPABASE_URL` | Your Supabase Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Your Supabase service-role key (server-side secret only) |
| `OWNER_USER_ID` | Your Supabase Auth user UUID |

The service-role key bypasses RLS. Keep it only in GitHub Actions secrets. Never share it or commit it to the repository.

## 5. Connect Pages CMS

1. Open https://app.pagescms.org and sign in with GitHub.
2. Select your private `recall-study-journal` repository and the `main` branch.
3. Pages CMS reads `.pages.yml` from the repository root.
4. Open **Daily notes** and create one entry for each study date.
5. The filename is automatically based on the creation date (`YYYY-MM-DD.md`). Set the **Study date** field to that same date.
6. Put everything studied that day in the single rich-text body. Use headings to separate subjects if useful, but do not create separate subject documents.
7. Insert images through the editor. Images are stored in `public/uploads`.
8. Save. The GitHub Action syncs the note and media to Supabase. Wait for the action to finish, then refresh Recall.

**One note per date:** open and edit that date's existing entry when adding more material on the same day. Do not create a second entry for the same date. The sync script checks for duplicate dates and fails safely instead of silently merging or overwriting them.

Pages CMS is a GitHub-backed editor, not a live database editor. Each save creates a Git commit; the workflow then syncs the private content into Supabase. This is intentional so the app can keep private notes behind authentication.

## 6. Revision behaviour

A new note is initially due one day after its study date. When you open a due note and finish reading it, choose **Mark revision complete**. There is no recall rating. The next revision is calculated from the day you actually completed the revision:

- First revision → 3 days later
- Second → 7 days later
- Third → 14 days later
- Fourth → 30 days later
- Fifth → 60 days later
- Sixth and later → 90 days later

If you miss a revision, it stays overdue. The schedule advances only when you explicitly mark the revision complete. Opening a note does not change its schedule. Editing note content does not reset its revision schedule.

## 7. Local preview

You can preview the public app shell locally with a static server. From the project directory:

```bash
python -m http.server 8000
```

Then open http://localhost:8000. Add your Supabase values to `config.js` first.

## Troubleshooting

- **"Supabase is not configured"**: check `config.js` contains the Project URL and publishable key.
- **Sign-up works but no notes appear**: check the email confirmation, GitHub Action secrets and the Actions run log.
- **GitHub Action says missing environment variables**: confirm all three repository secrets are spelled exactly as above.
- **Notes are not updating**: check the workflow run; make sure the Markdown file has front matter with `date: YYYY-MM-DD`.
- **Image unavailable**: check that the image is under `public/uploads`, the workflow uploaded it, and the `study-media` bucket and storage policy were created by the SQL.
- **Data API permission error**: explicitly expose `public.daily_notes` in Supabase Data API settings and re-check the SQL grants and RLS policies.

## Files

- `index.html`, `styles.css`, `app.js`, `config.js`: website
- `.pages.yml`: Pages CMS configuration
- `content/daily-notes/`: date-based Markdown source notes
- `public/uploads/`: Pages CMS image uploads
- `supabase/schema.sql`: database, RLS and private media bucket
- `scripts/sync-to-supabase.mjs`: private GitHub-to-Supabase sync
- `.github/workflows/deploy-and-sync.yml`: sync and GitHub Pages deployment
