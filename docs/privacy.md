# Privacy: helping improve PyroNudge

PyroNudge can learn from the people who use it, but only if they say yes. This page says what is sent, why, where it
goes, how long it is kept and how to delete it. The app shows the same lists next to its one sharing switch
(Settings, "Share and help improve PyroNudge") and in the question it asks once at first run. That one switch covers
both sharing textures and flipbooks with the asset library and sending what you make so the tool improves.

## The short version

- **Data collection is not enabled yet.** You can switch sharing on, but nothing is collected or sent until the
  project enables it.
- **Off by default.** Nothing is collected or sent until you switch sharing on, which also dedicates what is sent to
  the public domain (CC0). You can say no, or change your answer any time in Settings.
- **Nothing is sent when no upload endpoint is set.** An install only sends to its built-in upload address, or the one
  in `CONTRIBUTE_ENDPOINT`. Without one you can still switch sharing on, but nothing is collected or sent, and the
  first-run question is not asked.
- **No tracking.** There are no analytics, no cookies for tracking and no third-party services in the app. The only
  outside services are the AI and generation providers you add a key for yourself (see "Your own keys" below).
- **You can delete everything** stored under your install id with one button, "Delete my data".

## Why

What you make teaches the tool: good textures and flipbooks the AI made for you can be reused by everyone, the effects you keep make its suggestions better, your picks tune how it judges quality, and fixes many people make become short lessons for the AI. Nothing trains a big model and nothing costs you anything. It is off until you switch it on.

Concretely, a nightly job turns everyone's contributions into a small signed knowledge pack: recipe statistics (which
recipes and layers people keep and which they undo), new exemplar effects, newly shared library textures, refitted
weights of the quality bar, and short lessons from repeated fixes. Every install that has the pack check on downloads
it and uses it. No model is trained on your data and no AI service sees it on our side.

## What is sent, after you say yes

- Effects you keep or export: the effect graph, the prompt that made it, its bar scores and its look.
- Your picks between two versions, on the rating page and in the studio.
- Whether you kept or undid what the AI changed: the request, the change, and the outcome.
- Feedback you leave on a layer or the effect: its chips and sentence, the layer kind, the change the AI made for it, and whether you kept it.
- Textures and flipbooks the AI made that you already share with the library and that passed its safety check.

Before anything leaves your computer, the app removes from each effect graph its names, notes, labels, ids and file
references, and removes email addresses, links and file paths from prompts. The sentence you add to feedback is
treated exactly like a prompt. A feedback item names the layer by its kind and number (for example "layer 3, sparks")
and carries the graph before, the AI's version made for it and whether you kept or undid it, nothing else; praise
("great", nothing to fix) carries only the graph you praised. "Show what is sent" in Settings shows the
next upload exactly as it will be sent.

Feedback in the studio goes to the AI you chose (the in-app agent or your MCP client) whether or not you share
anything; this page is only about what is sent to the upload endpoint, and that needs your yes.

## Training readiness

The nightly job also counts how many contributions could later teach a generator (a prompt with a kept effect at the
quality bar, and feedback with the fix people kept) and can write them as JSONL files (`docs/training-export.md`).
They hold the same scrubbed, CC0 items described above, nothing more. They are not part of the knowledge pack, the
nightly run keeps them only when its operator switches the export on (then as a run artifact for 30 days), and
nothing is trained on them now.

## What is never sent

- Pictures, videos, sounds or files you uploaded.
- Your name, email, account, project or effect names, file paths or any text other than the prompts.
- Tracking, analytics or anything from other apps; there are no third-party services in the app.

## The install id

Every upload carries a random install id that is shown here. "Delete my data" removes everything stored under it.

The id is made at random on your install and says nothing about you. Next to it the app keeps a random install key
that only your install knows; the endpoint stores a hash of it, so nobody else can add to or delete your data.

## Licence

Switching sharing on (or saying yes at first run) includes: "I dedicate what I send to the public domain (CC0 1.0), so anyone may use it." This is what
lets the knowledge packs be published openly for everyone, including people who run their own copy of PyroNudge.

## Where it goes and who runs it

Uploads go to the app's built-in upload address (or the one set in `CONTRIBUTE_ENDPOINT`); Settings shows it under "Sent to", together with who runs it,
where the data is kept and for how long, as that endpoint reports it.

For the endpoint of the PyroNudge project:

- **Who:** the maintainer of the PyroNudge repository. The contact address is set when the endpoint goes live
  (`OPERATOR_CONTACT`) and shown in Settings under "Run by".
- **Where:** a Cloudflare Worker that stores uploads in a Cloudflare R2 bucket in the EU jurisdiction. The Worker
  keeps no request logs; your IP address is used only for a per-minute rate limit and is not stored.
- **Legal basis:** your consent (Art. 6(1)(a) GDPR), which you can withdraw any time in Settings.

Anyone can run their own endpoint (`infra/collect/`); then that operator is responsible for the data and the app
shows their details instead.

## How long

- Uploads are kept for 365 days, then deleted automatically.
- The knowledge packs made from them are aggregates (counts, weights, short lessons) plus the CC0 effects and
  textures chosen as exemplars or library entries. They are public release files and stay published.

## How to delete

- **Settings, "Delete my data":** takes what you shared out of the asset library, deletes everything stored under your
  install id on the endpoint, empties the local queue, switches sharing off and gives the install a new id. The endpoint remembers only that the id was deleted, so
  the nightly job drops it too.
- **Switch sharing off:** stops collecting at once and empties what was waiting to be sent. What was already sent
  stays until you delete it or it expires.
- If you lost access to your install, write to the operator with your install id.

What was already published in a knowledge pack cannot be pulled back from people who downloaded it; that is why only
aggregates and CC0 items go into packs.

## Knowledge pack downloads

When "Look for a new knowledge pack when the app starts" is on (Settings), the app downloads a small file from the
project's GitHub releases on start. GitHub sees the request, like any download; nothing about you or your work is
sent with it. Turn the switch off to stop it, or set `KNOWLEDGE_PACK_URL` to your own address.

## Your own keys: pictures, sounds and the AI

Settings > Keys (or `.env`) takes your own keys for Claude, fal, Google Gemini, OpenAI and ElevenLabs. Each one is
optional, and none of this has anything to do with the sharing switch above.

- **Where the keys stay.** On your computer only: encrypted (AES-256-GCM) in the data folder, with a machine key kept
  outside it, so a copy of the data folder carries no readable key. The page shows whether a key is set and its last
  four characters, never the key. The key routes answer only to this computer.
- **Where a key goes.** Each key goes only to its own provider, in a request header, never in a web address and never
  to another provider or to us: Claude to `api.anthropic.com`, fal to fal.ai, Gemini to
  `generativelanguage.googleapis.com`, OpenAI to `api.openai.com`, ElevenLabs to `api.elevenlabs.io`.
- **What is sent with it.** For a picture: the prompt (your words plus the studio's style text) and, for an edit, the
  one picture being changed. No name, email, account, project or effect names, and no user id (the OpenAI `user` field
  is not sent). The provider sees your computer's IP address, as with any web request.
- **Who is responsible.** You use the provider under your own account with it: that provider processes the prompt and
  picture under its terms and privacy policy, and you can look up and delete what it kept in its console. PyroNudge
  runs no server in between and keeps no copy anywhere else than your data folder.
- **Google Gemini.** The studio calls `generateContent`, which keeps no conversation on Google's side (unlike Google's
  Interactions API). On a paid Gemini API project Google does not use prompts or pictures to improve its products and
  logs them for a limited time for abuse monitoring only. On unpaid (free) quota Google may use them to improve its
  products and people may review them, except for users in the EEA, the UK and Switzerland, where the paid terms apply
  to free quota too. Google's picture models have no free tier on the API (checked December 2026), so picture requests
  run on a project with billing. Pictures carry Google's invisible SynthID watermark.
  Terms: https://ai.google.dev/gemini-api/terms
- **OpenAI.** The Image API keeps no state; OpenAI does not train on API data unless you opt in, and keeps abuse
  monitoring logs for up to 30 days. Zero data retention is available from OpenAI on request for the image endpoints.
  Data controls: https://developers.openai.com/api/docs/guides/your-data
- **Not shared.** Pictures made with a Gemini or OpenAI key stay yours. They are never offered to the shared library or
  sent to the upload endpoint, because those models are not on the list of models whose pictures may be passed on
  (`app/api/src/library/shareable-models.json`).
- **Removing a key** in Settings > Keys stops all requests to that provider at once.
