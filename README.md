# OpenKNX Suite – personal fork

> **This is a personal fork of the [OpenKNX Suite](https://github.com/OpenKNX/suite).** I add things here that streamline my own workflow and make me faster. For the official version, downloads and support, please go to the [original repository](https://github.com/OpenKNX/suite).

## Thank you

A huge thank you to **Marco Scholl ([@traxanos](https://github.com/traxanos))** and the whole [OpenKNX](https://github.com/OpenKNX) team! The Suite is their work: the Editor, the Device Manager, the Viewer and Virtual. This fork only adds a few things on top and would not exist without them. If you like the Suite, please support the original project.

## What this fork adds

![The MCP tab shows live how an AI program writes to a device](docs/images/mcp-control-room.png)

### MCP server for AI programs

AI programs such as Claude, Codex, Cursor or VS Code can read and edit the project that is open in the app: devices, parameters, links and group addresses. Every change appears in the history and can be undone.

- **Build up a project**: search the catalog, add, copy and delete devices, create areas, lines, buildings, rooms and group addresses.
- **Several changes in one step**: up to 50 changes that belong together, all or nothing, with a single undo.
- **Look before changing**: try out what a parameter change would show or hide, find settings that are currently hidden, compare two devices, check the project for unlinked objects and duplicates.

- **Off by default**, runs only on your own Mac, and has no access to passwords or keys.
- **Permissions per project**: no access, read only, or read and change. Access to the KNX bus is a separate setting and off at first.
- **On the bus, if you allow it**: read a device, compare its parameters with the project, program it. Programming up to 20 devices in one job, unloading, restarting, scanning, sending telegrams and reading group address values each have their own switch.
- The AI program is told to ask before it uses the bus. The app cannot check whether it does, so allow bus access only while you need it.

![Settings: MCP server and permissions per project](docs/images/mcp-settings.png)

### MCP tab: watch it live

See which program is working on which device, what it reads, changes or writes, and what was refused. For each device you see the steps and every value that differs between the device and the project.

![Comparing a device with the project](docs/images/mcp-compare.png)

### Security module: see and switch the protection

A security module can block programming by others while its safety mode is on. If your project contains one that the app knows, a shield in the top bar shows whether the protection is on, off or unclear.

- **Turn off with Touch ID**, turn on again with one click. The app takes the password from the project, so you do not have to type it.
- **Asks before programming** if the protection is on, and offers to turn it on again afterwards.
- **AI programs cannot switch it.** You can, also from the MCP tab and the settings of the module.
- The app shows only what the module itself reports. So far it knows one type of module, and it needs a fixed connection in the project. Mac only.

![The shield in the top bar shows that the safety mode is on](docs/images/security-module.png)

### Hidden settings of a device

Some devices have switches that the manufacturer does not show, for example for diagnostics. The crossed-out eye above the parameters lists them.

- **Preview first**: before anything changes, you see what appears, disappears or changes, and which links would be lost. You can undo it with ⌘Z.
- **Use with care**: only the manufacturer knows what such a switch does in the real device.
- AI programs get to see these settings only with a separate permission per project.

![Preview: what appears when a hidden setting is switched on](docs/images/hidden-settings.png)

### Catalog: check for new versions

One click in the **Catalog** tab compares your catalog and the devices of the open project with what is available online.

- **Online status per product**: newer version available, current, or not in your catalog yet. Devices of the project that are missing in the catalog appear in grey, with their addresses.
- **Load only what you need**: newer and missing products of your project are already checked. Loading adds them to the catalog and keeps the old versions. The project and the devices on the bus stay unchanged.
- **Straight to the device**: click an address to jump to that device in the project and update it there.
- **Goes online only when you click.** It asks only for the manufacturers in your project and catalog and keeps the list on your computer for the next check.
- **Sources**: the online catalog of the KNX Association, OpenKNX and, if you have a token and click "Keep searching", the KNX Product Search Database. For that one you see how many downloads you have left today.

![The Catalog tab shows newer versions and missing products](docs/images/catalog-updates.png)

### KNX IP Secure and tunnels

- **No fallback to an unsecured connection**: if the app knows a secure access for an interface, it connects only that way unless you explicitly choose an unsecured one. If it also knows the authentication code, it checks that it is talking to the right interface.
- **Keyring files with a wrong signature** are refused.
- **Pick a fixed tunnel** for a connection. The app then uses only that one and tells you when it is in use.
- **Reserved tunnels**: if a tunnel's name contains "reserved" or "Home Assistant", the app never takes it on its own.
- **Experimental, off by default:** tunnel table starting at 0 for individual interfaces. Not yet tested on a real device.

![Picking a fixed tunnel](docs/images/tunnel-choice.png)

### Everyday use

- **Touch ID** instead of typing the project password (Mac).
- **Passwords, codes and keys are hidden**, also in the device parameters. Click the eye to show them, or copy them without showing them.
- **⌘,** (Ctrl+comma on Windows and Linux) opens the settings.
- **Runs next to the official app** as "OpenKNX Suite Nightly", with its own icon, data folder and port.

![A hidden password with buttons to show and copy it](docs/images/password-field.png)

All screenshots show made-up sample data on a virtual KNX bus.

### Good to know

- I build and use this fork on a Mac with Apple Silicon. The MCP server, Touch ID and switching a security module work only there. I have not tested the additions on Windows, Linux or Docker.
- There are no ready-made downloads. How I build the app and the details of each change are in [docs/nightly.md](docs/nightly.md) (in German).
- Use at your own risk. Please do not report problems with these additions to the OpenKNX team.

---

*The original README follows.*

# OpenKNX Suite

The OpenKNX Suite is a collection of tools for KNX and OpenKNX devices: the OpenKNX Editor, an alternative to the official ETS, the OpenKNX Device Manager for managing your OpenKNX devices, the OpenKNX Viewer for browsing KNX projects, and OpenKNX Virtual, a virtual KNX bus for testing. You can run it as one desktop program (OpenKNX Suite, with an installer on Windows) or as a Docker image.

**Local use only:** The OpenKNX Suite is a local project. It must never be reachable from the internet. How to report security problems confidentially: [SECURITY.md](SECURITY.md).

**Read this in:** [English](README.en.md) · [Deutsch](README.de.md)

**License:** [EUPL-1.2](LICENSE) · [all licenses incl. third-party components](LICENSES.md)

**Trademarks:** KNX and ETS are trademarks of the KNX Association. OpenKNX is an independent project and is not affiliated with the KNX Association, which neither reviews nor supports the software. All other trademarks belong to their respective owners.
