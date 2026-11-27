# Deploying DecodeX to Vercel

Run these in PowerShell from this `vercel-deploy` folder.

1. Install the CLI and sign in
   npm i -g vercel
   vercel login

2. Create the project (accept the defaults; name it e.g. `decodex-ctf`)
   vercel

3. Add the database (free): Vercel dashboard -> your project -> Storage ->
   Create Database -> "Upstash for Redis" -> connect it to this project.
   This sets KV_REST_API_URL and KV_REST_API_TOKEN automatically.

4. Set your secret (keep the same value as before so team tags/layouts match)
   vercel env add SECRET production
   (the old default was DECODEX_MASTER_SECRET_2026)

5. Deploy to production
   vercel --prod

Your permanent URL is https://<project-name>.vercel.app. You can change it under
Project -> Settings -> Domains, or attach your own domain there.

Notes
- The flag is baked into assets_private/flap.wav. To change it, regenerate with
  `python ..\tools\gen_assets.py --outdir assets_private --flag "DecodeX{...}"`, then redeploy.
- Reset all team progress: Upstash console -> Data Browser -> delete `team:*` keys.
