# Session Island

See when Claude Code needs you, without going back to your desk.

<table>
  <tr>
    <td width="62%">
      <p><b>Working</b></p>
      <img src="docs/island-working.png" alt="Dynamic Island with a prompt icon and a running timer">
      <p><b>Needs you</b></p>
      <img src="docs/island-approve.png" alt="Dynamic Island with a question mark and the word Approve?">
    </td>
    <td width="38%">
      <img src="docs/app.png" alt="The app showing that Claude Code is waiting for approval, with a timer">
    </td>
  </tr>
</table>

See what Claude Code is doing on your iPhone's Dynamic Island: working, waiting
for you, done, failed, crashed and more, with a running timer. Tap it to open the
session in the Claude app, where you can approve (requires Remote Control).

Free, no Mac and no paid Apple account needed. You do need to be comfortable
with git and a terminal.

> Unofficial. Not made, endorsed or supported by Anthropic.

**Before you start**

- Setup involves Sideloadly and Cloudflare, and GitHub Actions if you build the app
  yourself.
- With a free Apple ID, you need to reinstall the app every 7 days.
- iOS ends the Live Activity after 8 hours. Open the app to restart it.
- It shows status only. You approve prompts in the Claude app or your terminal.

## Why not just use Claude's notifications?

You can, and they work well. Claude Code's Remote Control can send a push when it
needs you or finishes. Session Island adds a live status you can check at a glance,
including working, failed and crashed, with a timer. Auto mode also cuts down on
permission prompts, but sessions can still stop, fail or finish while you are away.

## How it works

    Claude Code plugin  →  your own relay  →  iPhone app
       (computer)           (Cloudflare)      (Dynamic Island)

The plugin notes when Claude starts, needs you or finishes. Updates are encrypted
on your computer and only your phone has the key. They hold the status and
activity (such as "editing"), project folder name, times, error code and, with
Remote Control, the session link. Prompts, replies, commands, code and full paths
are never sent. The relay keeps the latest encrypted update for up to 7 days.
Cloudflare can see when you and your phone connect, and from where.

## What you need

- Claude Code, Node.js 22.19 or later and git. Only Windows has been tested.
- An iPhone with a Dynamic Island on iOS 17 or later. Others show the Lock Screen
  card only.
- Free Cloudflare and Apple accounts
- [Sideloadly](https://sideloadly.io) (Windows or macOS) and a USB cable. On
  Windows it needs iTunes and iCloud from Apple's website, not the Microsoft Store.

## Set it up

### 1. Get the iPhone app

Download `SessionIsland.ipa` from the
[latest release](https://github.com/Wesley-Lo/session-island/releases/latest). It
is unsigned: Sideloadly signs it with your own Apple ID.

Or build it yourself, which needs a free GitHub account:

1. Fork this repository and open **Actions** in your fork. Turn workflows on.
2. Choose **iPhone app**, then **Run workflow**.
3. When it is done, open the run, download **SessionIsland** and unzip it.

### 2. Install it

1. Connect the iPhone by USB and drag `SessionIsland.ipa` into Sideloadly.
2. Under Advanced Options tick **Use automatic bundle ID**. Do not remove plug-ins:
   one of them is the Dynamic Island.
3. Enter your Apple ID and press Start. Sideloadly is a third-party tool, so you
   may prefer a spare Apple ID.
4. On the iPhone, trust your Apple ID in Settings > General > VPN & Device
   Management, and turn on Settings > Privacy & Security > Developer Mode.

Apps installed with a free Apple ID stop opening after 7 days. Repeat this step to
renew it.

### 3. Put your relay online

    git clone https://github.com/Wesley-Lo/session-island.git
    cd session-island/relay
    npx wrangler@4 login
    npx wrangler@4 deploy
    cd ..

If PowerShell says running scripts is disabled, type `npx.cmd` instead of `npx`.

The first time, wrangler asks to register a workers.dev subdomain. Answer yes and
pick any free name. At the end it prints an address ending in `workers.dev`. Keep
it to yourself: strangers cannot read your status with it, but they could use up
your free plan.

### 4. Connect everything

Run these in the `session-island` folder, and keep the folder: the plugin is read
from it.

    claude plugin marketplace add "./"
    claude plugin install session-island@session-island
    node plugin/scripts/relay.js setup ADDRESS_FROM_STEP_3

A new address can take a few minutes to work. If setup says the relay could not be
used, wait and run it again.

Scan the code with the iPhone Camera app, open Session Island and tap Connect.
Allow location access while using the app: it only keeps the app awake. Then restart
Claude Code.

Anyone with the code can read and fake your status, so do not share or film it, or
the link below it. Run these commands yourself rather than asking Claude to, so
the code does not end up in a chat.

To open sessions by tapping the island, start Claude Code with
`claude --remote-control`, or type `/remote-control` in a session that is already
open. Without it there is no link to open, and the app tells you so.

## If the island does not update

- In the app's settings, check that **Stay awake using** is **Location**, and that
  iOS allows it under Settings > Privacy & Security > Location Services. Your
  position is never stored or sent. Silent audio also keeps the app awake, but iOS
  may then refuse to update the island.
- Leave the app running in the background. Closing it stops updates.
- iOS ends a Live Activity after 8 hours. Open the app to bring it back.
- Run `node plugin/scripts/relay.js status`.
- Run `node plugin/scripts/demo.js` to play the main statuses.

## Commands

    node plugin/scripts/relay.js pair      # show the code again
    node plugin/scripts/relay.js reset     # new key, disconnects every phone
    node plugin/scripts/relay.js off       # stop sharing and clear the relay
    node plugin/scripts/island.js watch    # live view in the terminal
    node plugin/scripts/island.js log      # events of the latest session

Sharing starts by itself when you use Claude Code. It runs as a background Node.js
process that stops 10 minutes after the last activity, or after 8 hours if a
session goes silent while working.

To uninstall, run `relay.js off`, then `claude plugin uninstall
session-island@session-island`, and delete `~/.session-island` and the
`session-island` Worker in Cloudflare.

No Cloudflare account? `node plugin/scripts/serve.js --pair` connects a phone on
the same Wi-Fi instead, while that window stays open. School and office networks
often block this. That code also holds your computer's name and local addresses.

## Known limits

- `Approve?` goes away when you answer, thanks to a status file that Claude Code
  does not document. If that file changes, it stays until the tool finishes.
- Icons move at one frame per second, because iOS stops normal animations there.
- Pressing Esc right after Enter leaves the status on working until your next
  prompt.
- One phone shows one computer, and one session at a time. A session that needs you
  comes first.
- Logs stay on your computer in `~/.session-island`. Those older than 7 days are
  deleted when a new session starts.

## Development

    node --test

`ios/tools/make_fonts.py` draws the app icon and the animations.

## License

GPL-3.0, see [LICENSE](LICENSE). `plugin/vendor/qrcode.js` is by Kazuhiko Arase,
under the MIT license. Claude and Claude Code are trademarks of Anthropic.
