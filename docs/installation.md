# Installation

This page helps you install CostWire, start it, update it and remove it.

- [Choose your way](#choose-your-way)
- [Without Node](#without-node): [Windows](#windows), [macOS](#macos), [Linux](#linux)
- [With npm](#with-npm)
- [From the source code](#from-the-source-code)
- [With Docker](#with-docker)
- [What to type in the other guides](#what-to-type-in-the-other-guides)
- [Look around first](#look-around-first)
- [Start and stop it every day](#start-and-stop-it-every-day)
- [Update](#update)
- [Remove](#remove)
- [From version 0.1.0](#from-version-010)

## Choose your way

| You have | Take | You need |
|---|---|---|
| Any computer, and you want the shortest way | [The download without Node](#without-node) | Nothing else |
| Node.js 22.16 or newer | [The package for npm](#with-npm) | [Node.js](https://nodejs.org) |
| Git and Node.js, and you want to read or change the code | [The source code](#from-the-source-code) | Git and Node.js 22.16 or newer |
| Docker | [A container built from the source](#with-docker) | Git and Docker with Compose |

You need Windows, macOS or Linux, a browser from 2024 or later, and about 200 MB of free space. You do not create an account.

Install only from the GitHub release or the source repository. There is no official CostWire package on the npm registry.

> [!NOTE]
> We use CostWire on Windows 11. Our release workflow tests the downloads on Windows, macOS and Linux, on both x64 and ARM64. It also checks the Docker image.

## Without Node

This is a folder that holds CostWire and the copy of Node.js it runs on. Nothing is installed. To remove it, you delete the folder.

Get the file for your system from the [0.1.12 release](https://github.com/ExtraHighEffort-Labs/costwire/releases/tag/v0.1.12), under **Assets**:

| Your computer | File |
|---|---|
| Windows, most computers | `costwire-0.1.12-windows-x64.zip` |
| Windows on ARM | `costwire-0.1.12-windows-arm64.zip` |
| Mac with Apple silicon (M1 or newer) | `costwire-0.1.12-macos-arm64.tar.gz` |
| Mac with Intel | `costwire-0.1.12-macos-x64.tar.gz` |
| Linux, most computers | `costwire-0.1.12-linux-x64.tar.gz` |
| Linux on ARM | `costwire-0.1.12-linux-arm64.tar.gz` |

CostWire itself is not signed, so your system may warn you when you start it. You can [check the file](#check-the-download) first.

### Windows

1. Right-click the downloaded `.zip` file and choose **Extract All**.
2. Open the new folder, then the folder `CostWire` in it.
3. Double-click `CostWire.cmd`. The Windows package is unsigned. [Check the download](#check-the-download) before opening it.

A black window opens, and the dashboard opens in a window of its own. That needs Chrome, Edge or Brave. Without one of them, it opens in your browser.

Keep the black window open while you use CostWire. Close it to stop.

### macOS

Unpack the file in the terminal, not with a double-click. macOS may refuse to start a program that Finder unpacked.

1. Open **Terminal**.
2. Go to the folder with the download:

   ```sh
   cd ~/Downloads
   ```

3. Unpack the file. On a Mac with Intel, write `x64` in place of `arm64`:

   ```sh
   tar -xf costwire-0.1.12-macos-arm64.tar.gz
   ```

4. Start CostWire:

   ```sh
   ./costwire/costwire
   ```

Your browser opens http://localhost:4321. Press Ctrl+C in the terminal to stop.

If the file is not found, your browser may have unpacked half of it. Leave out `.gz` at the end of the name.

### Linux

You need a system with glibc, such as Debian, Ubuntu, Fedora or Arch. On Alpine, install Node.js and use [the package for npm](#with-npm).

1. Open a terminal and go to the folder with the download:

   ```sh
   cd ~/Downloads
   ```

2. Unpack the file. On an ARM computer, write `arm64` in place of `x64`:

   ```sh
   tar -xf costwire-0.1.12-linux-x64.tar.gz
   ```

3. Start CostWire:

   ```sh
   ./costwire/costwire
   ```

Your browser opens http://localhost:4321. Press Ctrl+C in the terminal to stop.

### Check the download

Each release has a file called `SHA256SUMS`. It lists a checksum for every file: a long number that changes when the file changes. Work out the checksum of your download and compare it with the line in that list.

| System | Type this in the folder with the download |
|---|---|
| Windows, in PowerShell | `Get-FileHash costwire-0.1.12-windows-x64.zip` |
| macOS | `shasum -a 256 costwire-0.1.12-macos-arm64.tar.gz` |
| Linux | `sha256sum costwire-0.1.12-linux-x64.tar.gz` |

PowerShell writes the letters as capitals. That makes no difference.

You can also use the GitHub CLI to verify that the release workflow built the file. Replace the filename with your download.

```sh
gh attestation verify costwire-0.1.12-windows-x64.zip --repo ExtraHighEffort-Labs/costwire
```

## With npm

You need [Node.js](https://nodejs.org) 22.16 or newer. Type `node --version` to see which one you have.

1. Download `costwire-0.1.12.tgz` from the [0.1.12 release](https://github.com/ExtraHighEffort-Labs/costwire/releases/tag/v0.1.12). Do not unpack it.
2. Open a terminal in the folder with the download. On Windows 11, right-click an empty place in the folder and choose **Open in Terminal**.
3. Install the file:

   ```sh
   npm install --global ./costwire-0.1.12.tgz
   ```

   npm answers `added 1 package`. CostWire needs no other packages.

4. Start CostWire:

   ```sh
   costwire
   ```

Your browser opens http://localhost:4321. Press Ctrl+C in the terminal to stop.

If PowerShell says that running scripts is disabled on this system, use the Command Prompt instead, or type `npm.cmd` and `costwire.cmd`.

## From the source code

You need Git and [Node.js](https://nodejs.org) 22.16 or newer.

1. Get the code:

   ```sh
   git clone https://github.com/ExtraHighEffort-Labs/costwire.git
   ```

2. Go to its folder:

   ```sh
   cd costwire
   ```

3. Start CostWire. There is nothing to install or build:

   ```sh
   node bin/costwire.mjs
   ```

Your browser opens http://localhost:4321. Press Ctrl+C in the terminal to stop.

## With Docker

In a container, CostWire does not start without an access token. That is a text that everyone has to enter before they see the dashboard.

1. Get the code and go to its folder:

   ```sh
   git clone https://github.com/ExtraHighEffort-Labs/costwire.git
   cd costwire
   ```

2. Make a file called `.env` in this folder, with this line. Put a text of your own after the `=`, with at least 16 characters that nobody can guess. CostWire refuses the one shown here.

   ```sh
   COSTWIRE_ACCESS_TOKEN=a-long-random-text
   ```

3. Build and start it:

   ```sh
   docker compose up --detach
   ```

4. Open http://localhost:4321, enter your text under **Access token** and choose **Open**.

What is different in a container:

- **Keys** belong in the same `.env` file, under [these names](configuration.md#keys). Run the third step again after you change the file. A container has no encrypted place for keys. If you paste a key in the dashboard, CostWire asks before it saves it as plain text.
- **Your data** is in a Docker volume called `data`. Do not share one data folder between a CostWire in a container and one outside it. Both could write to the same database without knowing of each other.
- **Only this computer** can open the dashboard, because `compose.yaml` publishes the port on `127.0.0.1`. Leave that address there. To open it from elsewhere, see [From another computer](configuration.md#from-another-computer).

The demo needs no token and keeps nothing:

```sh
docker build --tag costwire .
docker run --rm --publish 127.0.0.1:4322:4322 costwire demo --no-open
```

Then open http://localhost:4322.

## What to type in the other guides

The other guides write commands with `costwire` in front, for example `costwire report`. That is what you type after an installation with npm. With the other ways, put this in its place:

| You use | Type this in place of `costwire` | Where |
|---|---|---|
| The download on Windows | `.\CostWire.cmd` | In a terminal in the folder `CostWire` |
| The download on macOS or Linux | `./costwire` | In a terminal in the folder `costwire` |
| The source code | `node bin/costwire.mjs` | In a terminal in the folder of the code |
| Docker | `docker compose exec costwire node bin/costwire.mjs` | In a terminal in the folder of the code |

To open a terminal in a folder on Windows 11, open the folder in File Explorer, right-click an empty place in it and choose **Open in Terminal**.

So `costwire report` becomes `.\CostWire.cmd report` on Windows.

If you want to type `costwire` from anywhere with the download, add its folder to the `PATH` of your system. That is the list of folders your system looks in for programs.

[All commands](commands.md) are on a page of their own.

## Look around first

The demo is the whole dashboard with invented apps and amounts. You need no key for it. You can click and change everything. It is kept in memory, contacts no provider and does not touch your own data.

- **In the dashboard:** choose **Open the demo** on the **Welcome** page, or open http://localhost:4321/demo/.
- **On the command line:** type `costwire demo`. Your browser opens http://localhost:4322. Press Ctrl+C to end it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/overview-dark.png">
  <img src="images/overview-light.png" alt="The first page of the demo: what was spent this month, what the month will come to, the cost of each project and service, alerts, and what is left on each balance.">
</picture>

When you are ready for your own numbers, choose **Connect an account** on the **Welcome** page. [Getting started](getting-started.md) goes through it step by step.

## Start and stop it every day

| You want to | Type |
|---|---|
| Open the dashboard. If it is running already, it opens the one that is | `costwire` |
| Run it without keeping the terminal open | `costwire start --background` |
| Stop it | `costwire stop` |
| Start it each time you sign in to your computer | `costwire autostart on` |
| End that | `costwire autostart off` |
| See whether everything is in order | `costwire doctor` |

**Keep it running if you can.** CostWire reads your accounts once an hour, and only while it runs. You can [change how often](configuration.md#settings-in-the-dashboard). Most providers report past days, so CostWire catches up on them the next time. Some, such as DeepSeek, only say how much is left of a prepaid balance (money you paid in before you use it). For those, CostWire divides what was spent between two readings over the time in between. More readings give more exact days.

**As an app:** Chrome and Edge can install the page. Open it and choose **Install** in the address bar. In Safari on a Mac, choose **File → Add to Dock**.

### On a server

A server has no browser to open. Connect from your own computer with SSH, then open http://localhost:4321 there:

```sh
ssh -L 4321:localhost:4321 you@your-server
```

A server usually has no keyring either, which is where Linux keeps secrets. Put your keys in the [`.env` file](configuration.md#the-environment).

If the dashboard does not have to run all the time, let `cron` read your accounts. This line does it every hour. `cron` needs the full path of the program, which `which costwire` tells you:

```text
0 * * * * /usr/local/bin/costwire sync
```

### Keys on a Linux desktop

CostWire keeps keys in the keyring of your desktop. It needs the program `secret-tool` for that. Debian and Ubuntu have it in the package `libsecret-tools`, Fedora and Arch in `libsecret`. Without it, you can keep keys in a plain text file or in the environment.

## Update

**Choose v0.1.12 explicitly.** It follows 0.1.110 even though version sorters rank it lower. These two releases use the same database format. [Back up your data](backup.md) before changing versions. If you skipped 0.1.110 and still have an older database format, keep the automatic backup made before conversion. Earlier versions need that backup to open your data.

The data folder is separate from the program, except for some [installations of version 0.1.0](#move-the-data-out-of-the-programs-folder). Run `costwire doctor` and move any data still inside the program folder before replacing it.

1. Stop CostWire with `costwire stop`, or close its black window on Windows.
2. Get the new version:

   | You use | Do this |
   |---|---|
   | The download | [Download the new file](https://github.com/ExtraHighEffort-Labs/costwire/releases/tag/v0.1.12), unpack it in a new folder and keep the old one until you verify your data |
   | npm | Download the new `.tgz` file and install it as [above](#with-npm) |
   | The source code | Run `git pull` |
   | Docker | Run `git pull`, then `docker compose up --detach --build` |

3. Start CostWire.
4. If you use `costwire autostart on` and the folder of CostWire or your version of Node.js changed, run it again.

If a new version stores data in another way, it makes a backup first and then converts your data. The [changelog](../CHANGELOG.md) says what changed.

### Go back to an older version

An older version cannot open data that a newer one has converted. It says so when you start it. In that case you need the backup that the update made.

1. Stop CostWire.
2. Install the older version from the [list of releases](https://github.com/ExtraHighEffort-Labs/costwire/releases), in the same way as the current one.
3. List your backups:

   ```sh
   costwire restore
   ```

4. Look for the one with **Before an update of CostWire** next to it, and copy its name.
5. Type `costwire restore` with that name after it, and answer `y`.

What was recorded after the update is not in that backup.

## Remove

1. Open **Accounts**, open each account and choose **⋯ → Disconnect…**, then **Disconnect**. CostWire then forgets the key. The key itself still works, so delete it at the provider too.
2. Run `costwire autostart off`.
3. Run `costwire stop`.
4. Run `costwire doctor` and write down the folder it shows next to **Data**. If it says that the folder is inside the folder of the program and you want to keep your history, [move it](#move-the-data-out-of-the-programs-folder) first.
5. Remove the program:

   | You use | Do this |
   |---|---|
   | The download, or the source code | Delete the folder |
   | npm | Run `npm uninstall --global costwire` |
   | Docker | Run `docker compose down`. This keeps your data. `docker compose down --volumes` deletes it |

6. To delete your history as well, delete the [data folder](configuration.md#the-data-folder) from step 4. You cannot undo this.

If you did not disconnect your accounts, keys can still be in the macOS keychain or the Linux keyring. On a Mac, open **Keychain Access**, search for `CostWire` and delete what you find. On Linux, run `secret-tool clear service costwire`. On Windows, the keys are in the data folder.

## From version 0.1.0

This part is only for people who used CostWire 0.1.0. It ran from its source code, on the branch `master`. The current version is on the branch `prod`.

**To go on in the same folder:**

1. Stop CostWire 0.1.0.
2. In its folder, get the new version and start it:

   ```sh
   git fetch
   git switch prod
   node bin/costwire.mjs
   ```

CostWire reads `costs.json`, `settings.json`, `keys.json` and `projects.json` once, and says how much it brought over. It does not change these files, so you can still start 0.1.0 on them. New charges go into the new database only.

**If you installed CostWire in another way,** bring the old data in before you connect an account. Afterwards it is refused, so that nothing is counted twice:

```sh
costwire import path/to/costwire/data
```

Keys in the environment can stay where they are. CostWire brings the old data in first.

### What is different

- **Some totals changed.** 0.1.0 had mistakes that are [corrected now](../CHANGELOG.md#corrected). The charges are the same.
- **Days that could not be read** are shown as not read. 0.1.0 showed them as $0.
- **Your keys** are read from `keys.json` until you choose **Encrypt them** on the first page. That also takes them out of `keys.json`, so 0.1.0 would need them again. Wait until you are sure that you stay with the new version.
- **CostWire may ask whose an account is** when you add a key. 0.1.0 did not write that down. Your answer decides whether the old history goes on with this key.
- **The variables of 0.1.0** still work. There are [better names](configuration.md#keys) for new keys.
- **`npm run dashboard`, `npm run sync` and `npm run report`** still work in a folder with the source code.

### If the old files cannot be read

**If `costs.json` is damaged,** CostWire says so and starts without it. Do not connect an account yet: once there is one, the old data stays out. Keys in the environment are not used until this is solved.

1. Stop CostWire.
2. Put a good copy of `costs.json` in the place of the damaged one. If you have none, move the file somewhere else to go on without it.
3. Start CostWire. It tries again.

**If another file is damaged,** the rest is brought over. CostWire says what is missing: the keys, the projects, or the credits and warning levels.

### Move the data out of the program's folder

Version 0.1.0 kept its data in the folder `data` inside its own folder. CostWire goes on using it there until you move it. `git pull` leaves it alone, but it is lost when you delete the folder.

1. Run `costwire stop`.
2. Move everything in the folder `data` to the [data folder](configuration.md#the-data-folder) of your system. If there is a file `.env` in the folder of the program, move it there too.
3. Run `costwire doctor`. The line **Data** shows the new folder.

Keys that Windows encrypted still work after the move, because it is the same computer and the same user.
