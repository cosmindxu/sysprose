# Installing and hosting Sysprose

Sysprose is a web page. It needs no server. Models stay in your browser unless you export one, save it to Google Drive or join a
collaboration room. A link can ask you to join one: the page then names the room and the relay, and joins only if you say so.

Pick what you want to do:

| You want to | Go to |
|---|---|
| Use it | [1](#1-use-it-without-installing) |
| Run it on your computer | [2](#2-run-it-on-your-computer) |
| Host it for a team | [3](#3-host-it) |
| Check models from a script or in CI | [4](#4-check-models-from-the-command-line) |
| Let people open and save in Google Drive | [5](#5-google-drive) |
| Look up a setting | [6](#6-settings) |

## 1. Use it without installing

Open <https://cosmindxu.github.io/sysprose/> in a current browser.

## 2. Run it on your computer

You need [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/) 22 or 24 (others are not tested), with about 400 MB of free disk.

```bash
git clone https://github.com/cosmindxu/sysprose.git
cd sysprose
npm ci
npm run dev
```

Open <http://localhost:5173>. You should see the sample model. `npm ci` may print warnings about install scripts; the steps in
this guide work without them.

To run the built version instead: `npm run build && npm run preview`, then <http://localhost:4173>.

These two local servers also run the proof checks (z3) in the page. A page on an ordinary web host cannot: use the command line
there ([4](#4-check-models-from-the-command-line)).

**Update:** `git pull && npm ci`.

**On Windows**, a line such as `NAME=value npm run serve` is written `$env:NAME='value'; npm run serve` in PowerShell, `python3` is
usually `py`, and two commands joined by `&&` go on two lines. This guide was tried on Linux only.

## 3. Host it

### The app

```bash
npm ci
npm run build
```

Put the contents of `dist/` (about 50 MB) on any static web host, in any folder. To try it first:

```bash
cd dist && python3 -m http.server 8080 --bind 127.0.0.1     # http://localhost:8080
```

On **GitHub Pages**: fork the repository and choose Settings → Pages → Source: GitHub Actions. The workflow
`deploy-pages.yml` publishes each push to `main`.

In a fork, GitHub may first ask you to enable workflows in the **Actions** tab; then push, or run the workflow there.

The app has no accounts. Whoever can reach the page can use it. People do not see each other's models, unless they share a
browser profile or join the same collaboration room. To limit who can open the page, protect the address at your web host.

To open a model from a link, put the file beside `index.html` and share `?model=my-model.sysml`. **Anyone who can reach the site
can download that file.** On GitHub Pages, commit it to the folder `public/`; the build copies it.

### The API server (optional)

Only for tools that want the SysML v2 REST API or OSLC. The app does not use it.

```bash
SYSML_API_TOKEN=choose-a-secret npm run serve     # http://127.0.0.1:5178
```

or with Docker:

```bash
docker build -t sysprose-api .
docker run -p 127.0.0.1:5178:5178 -e SYSML_API_TOKEN=choose-a-secret sysprose-api
```

Check it:

```bash
curl http://localhost:5178/health
curl -H "Authorization: Bearer choose-a-secret" http://localhost:5178/openapi.json
```

- **Without `SYSML_API_TOKEN` anyone who reaches the port can read, change and delete.** Outside Docker other computers cannot
  reach it until you set `HOST=0.0.0.0`. Without a token it answers only to `localhost` or its IP address, and refuses calls
  from web pages. To use a name (`http://api:5178`), or to let a page in, list it in `CORS_ORIGINS`, or set a token.
- With Docker, keep `127.0.0.1:` in `-p`; without it the port is open to your network.
- There is one token for everyone, and no HTTPS. For use over a network, put it behind a reverse proxy that adds HTTPS.
- It keeps its data in memory: a restart empties it.
- What it cannot read it refuses with 400 and a reason; an unknown id gives 404.

### The collaboration relay (optional)

For editing one model together. It passes changes between open pages and stores nothing.

```bash
npm run collab     # ws://127.0.0.1:1234
```

It takes pages of this computer only. For the app at another address, such as the public website, start it with
`COLLAB_ALLOW_ORIGIN=https://cosmindxu.github.io`. Only the pages you list are then let in; separate several with commas.

In an app on the same computer, choose **Collaborate**, enter a room name and connect. If the room has a model, it opens in place of
yours; the app asks first if yours is not saved. An empty room gets your model. For a relay elsewhere, open the app with its
address: `?collabUrl=wss://relay.example.org`. Connect then names that relay and asks before anything is sent to it. A page opened over `https` needs `wss://`, so put a reverse proxy with HTTPS
before the relay.

Before others can reach it (`HOST=0.0.0.0`), set both:

- `COLLAB_TOKEN=choose-a-secret`. Everyone enters it as **Secret** in the Collaborate panel. It can show in the logs of a
  proxy, so use it for nothing else.
- `COLLAB_ALLOW_ORIGIN=https://your-site.example`, the address of your copy of the app.

## 4. Check models from the command line

After `npm ci`, in the `sysprose` folder:

```bash
npm run check -- path/to/model.sysml                 # does it load, and is it well formed?
npm run sysprose -- verify path/to/model.sysml       # are its requirements met?
npm run sysprose -- --help                           # everything else
```

What is different from the version before is in [CHANGES.md](docs/CHANGES.md).

| Exit code | `check` | `verify` |
|---|---|---|
| 0 | no errors | every requirement was shown to hold |
| 1 | the model has errors | a requirement does not hold |
| 2 | the file could not be read, or the command is wrong | something could not be decided, the model did not load cleanly, or the command is wrong |

Other commands differ in places: see the [command reference](docs/CLI-REFERENCE.md).

`verify` uses the z3 solver, which `npm ci` installs. Without it, `verify` exits 2; `--engine literal` still judges the
requirements at the model's own values, which is no proof.

In **GitHub Actions**, in the repository that holds your model:

```yaml
on: push
permissions:
  contents: read
jobs:
  model:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { path: model, persist-credentials: false }
      - uses: actions/checkout@v4
        with: { repository: cosmindxu/sysprose, path: sysprose, ref: main, persist-credentials: false }
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci
        working-directory: sysprose
      - run: npm run check -- ../model/my-model.sysml
        working-directory: sysprose
```

Replace `main` with the full id of a commit you have looked at: the job then runs that version and no other.

## 5. Google Drive

Off unless you turn it on. Each site needs a Google project of its own, because Google ties the sign-in to the site's address.

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable the **Google Drive API** and
   the **Google Picker API**.
2. Set up the OAuth consent screen, with the one scope `drive.file`: the app then sees only files a person makes or picks with it.
3. Create an **OAuth client ID** of type *Web application*. Under *Authorized JavaScript origins* put your site's address without
   a path (`https://example.org`). It needs no redirect address.
4. For **Browse Drive…**, also create an **API key**, restricted to the Picker API and to the websites `https://example.org/*` and
   `https://docs.google.com/*`.
5. Fill in `public/drive.json` before you build, and commit it if GitHub Pages builds your site. Or replace `drive.json` beside
   `index.html` after each build:

```json
{
  "clientId": "123456789012-abc.apps.googleusercontent.com",
  "apiKey": "AIza…",
  "appId": "123456789012",
  "privacyUrl": "https://example.org/privacy/"
}
```

While the consent screen is in *testing*, only the people you list there can sign in.

`clientId` and `privacyUrl` (https) are required; `supportUrl` (https) is optional. `apiKey` and `appId` (the project number) come together or not at all. These
values are public by design; never put an OAuth client *secret* in the file.

Reload the page: a **Drive ▾** button appears. To try it on your own computer, add `http://localhost:8080` to the origins, and
`http://localhost:8080/*` to the websites of the API key, and serve `dist/` as in [3](#3-host-it). `npm run dev` and `npm run preview` send headers that break Google's sign-in
window; `SYSPROSE_NO_ISOLATION=1` before the command turns them off.

## 6. Settings

The hosted app reads `drive.json` and these parts of its address: `model`, `source` (a "Propose a change" link beside the model),
`room` and `collabUrl`. The rest are environment variables.

| Variable | For | Default | Meaning |
|---|---|---|---|
| `SYSPROSE_NO_ISOLATION` | `dev`, `preview` | off | `1`: Google sign-in works, proof checks do not run in the page |
| `SYSPROSE_NO_Z3` | command line | off | `1`: behave as if z3 were not installed |
| `HOST`, `PORT` | `serve` | `127.0.0.1`, `5178` | where the API server listens |
| `SYSML_API_TOKEN` | `serve` | none: open | the token every request must carry, except `/health` |
| `CORS_ORIGINS` | `serve` | no page without a token, any page with one | web addresses that may call the API, and names it may be reached by, separated by commas |
| `HOST`, `PORT` | `collab` | `127.0.0.1`, `1234` | where the relay listens |
| `COLLAB_TOKEN` | `collab` | none: open | the secret people enter in the Collaborate panel |
| `COLLAB_ALLOW_ORIGIN` | `collab` | pages of this computer or the relay's own IP address without a token, any page with one | web addresses that may connect, separated by commas |
| `COLLAB_MAX_ROOMS`, `COLLAB_MAX_CONNS_PER_ROOM` | `collab` | `512`, `256` | limits on load |

## 7. If something goes wrong

| What you see | Try |
|---|---|
| `Port 5173 is already in use` (or 4173) | Another copy is running. Stop it, or use another port: `npx vite --port 5200` for `dev`, `npx vite preview --port 5200` for `preview` |
| A blank page after opening `dist/index.html` from the disk | Serve the folder with a web server, as in [3](#3-host-it) |
| An old version after an update | Reload the page twice. **Do not clear the site's data** before you have exported your models: it deletes those saved in the browser |
| No **Drive ▾** button | `drive.json` must hold a `clientId` and be served as JSON. The browser console says what is wrong with a file it could read |
| Google says the origin is not allowed | The address in the browser must be one of the *Authorized JavaScript origins*, with the same `http` or `https` and port |
| Collaborate stays on *Disconnected* | Look at the window the relay runs in: it names the page it refused and what to set |
| The API answers 403 | It has no token and was called by a name or from a web page: the answer says what to set |
| `verify` says `solver absent` | Check that `SYSPROSE_NO_Z3` is not set, then run `npm ci` again |

What each part of the app does is in the [user guide](docs/USER-GUIDE.md). The licence is MIT; the bundled OMG library has its own
([LICENSES.md](docs/LICENSES.md)).
