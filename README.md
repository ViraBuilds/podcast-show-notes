# Podcast Show Notes

Free, browser-based transcript-to-show-notes for podcasters. Paste a transcript (or upload a `.txt` / `.srt` / `.vtt` file) and get:

- 5 title options
- A short episode summary
- Chapters with timestamps (or clearly-marked estimated positions when the transcript has no timestamps)
- Show-notes bullet points
- 3 quotable moments
- Ready-to-post social copy: X/Twitter, LinkedIn, Instagram caption, and a YouTube description block

Every section has its own Copy button, plus **Copy all** and **Download all as Markdown**.

100% free, no sign-up, no install, no build step. Not affiliated with Castmagic or any other paid tool — this does the core of the transcript-to-show-notes job for $0.

![podcast-show-notes live demo](https://api.microlink.io?url=https%3A%2F%2Fvirabuilds.github.io%2Fpodcast-show-notes%2F&screenshot=true&meta=false&embed=screenshot.url)

## Who it is for

Podcasters (and podcast producers, editors, and solo creators) who finish recording and then face hours of packaging work: titles, chapters, show notes, and social posts. If a paid tool's pricing is the only thing between you and publishing this week, this is your free shortcut.

## How to run it

No build, no server required:

1. Download or clone this folder.
2. Open `index.html` in any modern browser — double-clicking it works (file://). Serving it (e.g. `python3 -m http.server`) works too.
3. Deploy option: push to GitHub Pages — see below.

## Using the two modes

### 1. Free local mode (no key needed) — the default

Fully client-side, extractive generation. It parses your timestamps into chapter candidates at natural topic breaks, scores sentences for the notes, finds frequent meaningful phrases for title ideas, and drafts the social posts from those pieces. There are **zero network calls** in this mode.

Honest label: this is **basic keyword- and rule-based extraction, not AI**. It re-uses your best sentences and phrases rather than writing new prose. Expect good raw material and a strong starting draft — not polished ghostwriting. Quality depends on how clean your transcript is.

### 2. AI mode (your own free key)

Better writing quality, powered by a model you bring:

1. Create an account at **Groq** (console.groq.com) or **Z.ai** (open platform).
2. In the provider's dashboard, open **API Keys** and create a new key. General steps only — each provider's exact menu names change, so follow their current docs.
3. Back in this app: switch to **AI mode**, pick the provider, set the model (a sensible free default is pre-filled and the field is editable — check your provider's current model list, e.g. `console.groq.com/docs/models`), and paste your key.
4. Hit **Generate show notes**. The app calls the provider's OpenAI-compatible chat-completions endpoint directly from your browser and asks for structured JSON.

Free tiers change often — **check your provider's current free limits**; this app deliberately does not hard-code them.

### Working with long transcripts

Local mode handles long transcripts fine. In AI mode, transcripts longer than ~24,000 characters are truncated to their first ~24,000 characters so the request fits comfortably in free-model context windows — a visible note tells you when this happens (nothing fails silently). Very long transcripts (5,000+ words) also trigger a warning near the transcript box in both modes.

## Privacy (short version)

- Your transcript never leaves your browser in local mode. There is no server, no analytics, no tracking.
- In AI mode, the transcript and your API key go **only** to the provider you picked, **only** in the direct request you trigger. The key is never logged, never put in a URL, and never included in exports or autosave.
- The optional "remember key on this device" checkbox (default **off**) stores the key as plain text in your browser's localStorage — only tick it on a device only you use.
- Transcript, fields and settings autosave to your browser's localStorage; you can export the project as JSON and re-import it anywhere. Exports never contain the key.

## Honest limits

- Local mode is **extractive, not generative** — it's a smart highlighter, not a writer.
- AI quality depends entirely on the free model you use; small free models can skip JSON fields or ramble (the app shows a friendly error and keeps your previous results).
- AI mode requires **your own** key; there is no bundled key and no proxy.
- Timestamp chapter detection is heuristic: it reads pauses, speaker changes and conversation markers. Messy auto-transcripts can produce imperfect chapter boundaries.
- Everything runs client-side in JavaScript, so very old browsers may struggle; any current Chrome/Firefox/Safari/Edge is fine.

## Deploy on GitHub Pages

1. Push these files to a GitHub repository (the ZIP already contains `.nojekyll`, so no Jekyll processing happens).
2. In the repo: **Settings → Pages → Build and deployment → Source: Deploy from a branch**.
3. Choose the branch (e.g. `main`) and the root (`/`) folder, save.
4. Your app is live at `https://<username>.github.io/<repo>/`.

Because it's static vanilla files, any static host (Netlify, Cloudflare Pages, GitLab Pages…) works the same way: upload the folder, done.

## Files

```
index.html    the app (single page)
styles.css    the dark podcast-studio theme, responsive to 390px
app.js        parsers, local extractive engine, AI mode, markdown, storage
README.md     this file
LICENSE       MIT
.gitignore    repo hygiene
.nojekyll     GitHub Pages: skip Jekyll processing
```

## Donate

If this saved you a few hours (or a $29/month subscription), donations are appreciated — no pressure, the tool stays free either way:

- **TON:** `UQAdlJHWw-2wkhmYEQDVb-bfsNdwKEFfF5T4MtuBSw5GJrdD`
- **EVM:** `0xf38cAF0757B611fD625cA2c392b24D79025D62c9`

## License

MIT — see [LICENSE](LICENSE). Copyright ViraBuilds.
