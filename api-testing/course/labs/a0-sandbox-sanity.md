# Lab A0: Start and Sanity-Test the TaskFlow Sandbox

**Module:** A0 · Sandbox Setup & Sanity Test
**Time:** about 20 minutes
**Environment:** Local Twin (`http://127.0.0.1:8787`, no real accounts or secrets) or your deployed Cloudflare Workers URL
**Source:** [jon-salud/taskflow-api-sandbox](https://github.com/jon-salud/taskflow-api-sandbox) (mirror of `../../sandbox/`)

## Goal

Start the TaskFlow API Testing Sandbox (locally, in GitHub Codespaces, or via a hosted Cloudflare Workers URL) and verify its core endpoints, session isolation, fault-injection headers, daily-quota guard, and automated 13-check suite before starting Module A1.

## Before you start

- Node.js 22.19+ (22/24 LTS) and `npm` installed (`node -v`).
- `curl` (macOS/Linux) or `curl.exe` in Windows PowerShell (`curl` in Windows PowerShell 5.1 is an alias for `Invoke-WebRequest`).
- Optional: Bruno, Postman, or a modern browser for viewing `/docs`.

## Steps

1. **Configure and start the Local Twin.** Clone [jon-salud/taskflow-api-sandbox](https://github.com/jon-salud/taskflow-api-sandbox) (or click **Code → Codespaces → Create codespace on main**, which auto-runs setup):

   ```sh
   git clone https://github.com/jon-salud/taskflow-api-sandbox.git
   cd taskflow-api-sandbox
   cp .dev.vars.example .dev.vars
   npm install
   npm run types
   npx wrangler d1 migrations apply DB --local -y
   npm run dev
   ```

   Leave this terminal running. *(In **GitHub Codespaces**, still use `http://127.0.0.1:8787` inside your Codespace terminal, and open `/docs` via the **Ports** tab's forwarded URL `https://<codespace>-8787.app.github.dev/docs`; if using desktop Postman/Bruno outside the browser, set port `8787` visibility to **Public**.)*

2. **Verify health and interactive docs.**
   - Open `http://127.0.0.1:8787/docs` in a browser (or the **Ports → 8787 → Open in Browser** link in Codespaces) to see the Scalar OpenAPI 3.1 reference.
   - Run `curl -i http://127.0.0.1:8787/health` (use `curl.exe` on Windows) and confirm `200 OK` with `"status": "ok"`.

3. **Confirm unauthenticated protection (`401`).**
   - Call `GET /api/v1/tasks` with no `Authorization` header:

   ```sh
   curl -i http://127.0.0.1:8787/api/v1/tasks
   ```

   Confirm status `401` and error code `"UNAUTHORIZED"`.

4. **Log in as Alice and create an isolated task (`201`).**
   - `POST /api/v1/auth/login` with `{"email":"alice@acme.test","password":"demo-alice-pass"}` to get your Bearer `accessToken`.
   - Call `POST /api/v1/tasks` with headers `Authorization: Bearer <token>`, `X-Session-Id: my-sanity-check`, and `Idempotency-Key: sanity-1`. Repeat the exact same request once more and verify both return the **same task ID**.

5. **Run the automated 13-check verification suite.** In a second terminal inside `taskflow-api-sandbox/`:

   ```sh
   npm run verify
   ```

   Confirm `All 13 sandbox checks passed against http://127.0.0.1:8787`.

## Prove it can fail

Send a cross-tenant request as Alice (`acme`) to Globex's fixture task `tsk_globex_1` — first normally, then with the fault-injection header:

1. Call `GET /api/v1/tasks/tsk_globex_1` with Alice's token and `X-Session-Id: my-sanity-check`. Confirm **`403 FORBIDDEN`**.
2. Repeat the exact call adding `-H "X-Bug-Mode: bola-bypass"`. Confirm **`200 OK`**, `X-Active-Bug-Mode: bola-bypass`, and Globex's task data leaking in the response!
3. Trigger a simulated upstream outage by calling `GET /api/v1/tasks` twice with `-H "X-Bug-Mode: flaky-503"`: the first call returns **`503`**, the second returns **`200`**.
4. Test the polite daily-quota guard by calling `GET /api/v1/tasks` with `-H "X-Bug-Mode: daily-limit-429"`: expect **`429`** with `Retry-After` and a link to `https://github.com/jon-salud/taskflow-api-sandbox`.

Now you have proved that your future BOLA and retry tests can actually catch real bugs when they happen.

## Self-check list

- [ ] `GET /health` returns `200 OK` and `/docs` loads the OpenAPI 3.1 reference
- [ ] Unauthenticated `GET /api/v1/tasks` returns `401 UNAUTHORIZED`
- [ ] Repeating `POST /api/v1/tasks` with the same `Idempotency-Key` returns the same task ID
- [ ] `GET /api/v1/tasks/tsk_globex_1` returns `403` normally and `200` with `X-Bug-Mode: bola-bypass`
- [ ] `npm run verify` passes all 13 checks (`All 13 sandbox checks passed`)

## Clean up

Reset your `my-sanity-check` D1 partition back to starter fixtures:

```sh
curl -s -X POST http://127.0.0.1:8787/api/v1/sandbox/reset -H "X-Session-Id: my-sanity-check"
```

## Hints

<details>
<summary>Hint 1: PowerShell curl errors or parameter errors</summary>

In Windows PowerShell 5.1, `curl` is an alias for `Invoke-WebRequest`, which rejects `-H` and `-d`. Always run `curl.exe` explicitly on Windows.

</details>

<details>
<summary>Hint 2: Migration or signing-secret error on startup</summary>

Make sure `.dev.vars` exists (copied from `.dev.vars.example`) and that you ran `npx wrangler d1 migrations apply DB --local -y` inside `taskflow-api-sandbox/` before `npm run dev`.

</details>

## Solution

<details>
<summary>Show one complete macOS/Linux verification sequence</summary>

```sh
# 1. Health & unauthenticated guard
curl -sf http://127.0.0.1:8787/health
curl -i http://127.0.0.1:8787/api/v1/tasks

# 2. Login as Alice (demo fixture)
TOKEN=$(curl -s -X POST http://127.0.0.1:8787/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@acme.test","password":"demo-alice-pass"}' \
  | node -e 'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>console.log(JSON.parse(d).accessToken))')

# 3. Create with session isolation + idempotency
curl -s -X POST http://127.0.0.1:8787/api/v1/tasks \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Session-Id: my-sanity-check" \
  -H "Idempotency-Key: sanity-1" \
  -H "Content-Type: application/json" \
  -d '{"title":"Verify sandbox works","priority":"high"}'

# 4. Prove BOLA detection works
curl -i http://127.0.0.1:8787/api/v1/tasks/tsk_globex_1 \
  -H "Authorization: Bearer $TOKEN" -H "X-Session-Id: my-sanity-check"
curl -i http://127.0.0.1:8787/api/v1/tasks/tsk_globex_1 \
  -H "Authorization: Bearer $TOKEN" -H "X-Session-Id: my-sanity-check" -H "X-Bug-Mode: bola-bypass"

# 5. Reset & run automated suite
curl -s -X POST http://127.0.0.1:8787/api/v1/sandbox/reset -H "X-Session-Id: my-sanity-check"
npm run verify
```

Each command targets an isolated `X-Session-Id` partition in D1 so other learners' sessions are untouched.

</details>

## Submit

Tick all 5 items on Slide 9 of Module A0 (`a0-verify`) to mark A0 complete and unlock Module A1.
