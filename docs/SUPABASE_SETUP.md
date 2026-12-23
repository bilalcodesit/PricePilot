# Setting up accounts (Supabase)

Supabase is the online service that stores PricePilot accounts and saved
products. This takes about 20 minutes, mostly in your web browser. You only do it once.

PricePilot works without this. Until it's done, everything is saved on the device only.

> **Not usable from start to finish at the moment.** PricePilot is now only an
> extension, and it can sign in but has no screen for creating an account or
> resetting a password. Those need a small web page of their own before accounts
> are switched on. The rest of this guide still describes the project correctly.

Supabase changes its website now and then, so a menu name may differ slightly
from what's written here. Look for the closest match.

## 1. Create the project

1. Go to https://supabase.com and create a free account, or sign in.
2. Choose **New project**. If asked for an organisation first, create one on the **Free** plan.
3. Fill in:
   - **Name:** PricePilot
   - **Database password:** choose **Generate**, and save it in a password manager. You won't need it for these steps.
   - **Region:** West Europe (**London**). This can't be changed later.
4. If you see an option called **Data API**, leave it **on**. Leave any other options as they are.
5. Choose **Create new project** and wait a few minutes until it's ready.

## 2. Create the tables

There is one file to run, once.

1. In VS Code, open `supabase/migrations/20261222120000_accounts_and_catalogue.sql`.
2. Click inside it, press **Ctrl+A** to select everything, then **Ctrl+C** to copy.
3. On the Supabase website, open **SQL Editor** in the left menu and start a new, empty query.
4. Press **Ctrl+V** to paste, then choose **Run**.
5. Supabase may warn that the query is "destructive" or mention row level
   security. That's expected: the file includes the instructions for deleting an
   account, and it sets up the security rules itself. Choose the plain **Run** option.
6. You should see **Success. No rows returned**.

If you see an error, nothing was changed. An error saying something **already
exists** normally means the file has already been run, so carry on to step 3.
For any other error, copy the message and stop there.

## 3. Sign-in settings

Open **Authentication** in the left menu.

**Email** (under **Sign In / Providers**, then **Email**):

- Email sign-in: **on**
- **Confirm email**: **on**. This may be on the main Sign In / Providers page instead.
- **Minimum password length**: **10**

Also check that **Allow new users to sign up** is **on**. Save your changes.

**Addresses** (under **URL Configuration**):

- **Site URL:** `http://localhost:5173`
- **Redirect URLs:** choose **Add URL** and enter `http://localhost:5173/**`

Save. Links in confirmation and password-reset emails return to these addresses.
Nothing answers there now. When accounts get a web page, put its real address here.

## 4. Find your two public values

- **Project URL:** choose **Connect** at the top of the project page, or look in
  **Project Settings > Data API**. It looks like `https://abcdefgh.supabase.co`.
  Copy only up to `.co`, with nothing after it.
- **Public key:** in **Project Settings > API Keys**. It's called the
  **Publishable key** and starts with `sb_publishable_`. Older projects call it
  the **anon public** key, which starts with `eyJ`. Either works.

> **Never share the secret key.** The same page shows a **secret** key
> (`sb_secret_…`) or a **service_role** key. It can read and change everyone's
> data. Don't put it in PricePilot's `VITE_` settings, an email, a chat or a
> screenshot. You don't need it for this setup.

The public key is safe to include in the app. The rules you added in step 2 are what protect people's data.

## 5. Put them in PricePilot

1. In VS Code, open the terminal (**Terminal > New Terminal**). It should show the PricePilot folder.
2. If there's no file called `.env` in the main folder yet, run:

   ```
   Copy-Item .env.example .env
   ```

   If you already have a `.env` file, skip this so you don't overwrite it.
3. Open `.env` in VS Code and fill in these two lines, with no spaces around the `=`:

   ```
   VITE_SUPABASE_URL=https://abcdefgh.supabase.co
   VITE_SUPABASE_ANON_KEY=sb_publishable_your_key_here
   ```

4. Leave the other lines as they are, and save.

`.env` stays on your computer. It's deliberately left out of the shared code.

## 6. Check it

In the terminal, run:

```
npm.cmd run check:supabase
```

Each line says **PASS** or **FAIL**, and each FAIL says what to do. The check
acts like a stranger who isn't signed in, to make sure they can't see or change
anyone's data. It never shows your key.

It can't check the password length or the addresses from step 3, so look over those yourself.

## 7. Rebuild PricePilot

The settings are only picked up when the app is built.

1. Run `npm.cmd run build`.
2. In Chrome, open `chrome://extensions` and choose the reload icon on the PricePilot card.
3. **Sign in** now appears at the top of the side panel. Creating an account has to
   wait for its own page (see the note at the top).

## Good to know

- **Emails are limited.** Supabase's built-in email sender is only for testing and
  allows very few emails an hour. If one doesn't arrive, check your spam folder, then
  wait an hour before trying again. Some projects only send to the email addresses
  of people in your Supabase organisation, so test with the address you use for
  Supabase. A proper email service is needed before launch.
- **Free projects can pause** after about a week without use. If sign-in suddenly
  stops working, open the project on supabase.com and choose **Restore**. Your data is kept,
  but don't leave a project paused for months.
- **See who has signed up** under **Authentication > Users**.
