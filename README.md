# OpenKNX Suite – personal fork

> **This is a personal fork of the [OpenKNX Suite](https://github.com/OpenKNX/suite).** I add things here that streamline my own workflow and make me faster. For the official version, downloads and support, please go to the [original repository](https://github.com/OpenKNX/suite).

## Thank you

A huge thank you to **Marco Scholl ([@traxanos](https://github.com/traxanos))** and the whole [OpenKNX](https://github.com/OpenKNX) team! The Suite is their work: the Editor, the Device Manager, the Viewer and Virtual. This fork only adds a few things on top and would not exist without them. If you like the Suite, please support the original project.

## What this fork adds

![The MCP tab shows live how an AI program writes to a device](docs/images/mcp-control-room.png)

### MCP server for AI programs

AI programs such as Claude, Codex, Cursor or VS Code can read and edit the project that is open in the app: devices, parameters, links and group addresses. Every change appears in the history and can be undone.

- **Off by default**, runs only on your own Mac, and has no access to passwords or keys.
- **Permissions per project**: no access, read only, or read and change. Access to the KNX bus is a separate setting and off at first.
- **On the bus, if you allow it**: read a device, compare its parameters with the project, program it. Unloading, restarting, scanning and sending telegrams each have their own switch.
- The AI program is told to ask before it uses the bus. The app cannot check whether it does, so allow bus access only while you need it.

![Settings: MCP server and permissions per project](docs/images/mcp-settings.png)

### MCP tab: watch it live

See which program is working on which device, what it reads, changes or writes, and what was refused. For each device you see the steps and every value that differs between the device and the project.

![Comparing a device with the project](docs/images/mcp-compare.png)

### Catalog: check for new versions

One click in the **Catalog** tab compares your catalog and the devices of the open project with what is available online.

- **Online status per product**: newer version available, current, or not in your catalog yet. Devices of the project that are missing in the catalog appear in grey, with their addresses.
- **Load only what you need**: newer and missing products of your project are already checked. Loading adds them to the catalog and keeps the old versions. The project and the devices on the bus stay unchanged.
- **Goes online only when you click.** It asks only for the manufacturers in your project and catalog and keeps the list on your computer for the next check.
- **Sources**: the online catalog of the KNX Association, OpenKNX and, if you have a token and click "Keep searching", the KNX Product Search Database. For that one you see how many downloads you have left today.

![The Catalog tab shows newer versions and missing products](docs/images/catalog-updates.png)

### KNX IP Secure and tunnels

- **Pick a fixed tunnel** for a connection. The app then uses only that one and tells you when it is in use.
- **Reserved tunnels**: if a tunnel's name contains "reserved" or "Home Assistant", the app never takes it on its own.
- **Interfaces that answer unencrypted** inside a secure tunnel work too. The [notes](docs/nightly.md#unverschlüsselte-telegramme-im-gesicherten-tunnel) (in German) explain what this means for security.
- **Programming continues** when an interface changes the address of the tunnel in use. Not yet tested on a real device.
- **Experimental, off by default:** tunnel table starting at 0 for individual interfaces. Not yet tested on a real device.

![Picking a fixed tunnel](docs/images/tunnel-choice.png)

### Everyday use

- **Touch ID** instead of typing the project password (Mac).
- **Passwords, codes and keys are hidden** until you click the eye.
- **⌘,** (Ctrl+comma on Windows and Linux) opens the settings.
- **Runs next to the official app** as "OpenKNX Suite Nightly", with its own icon, data folder and port.

All screenshots show made-up sample data on a virtual KNX bus.

### Good to know

- I build and use this fork on a Mac with Apple Silicon. The MCP server and Touch ID work only there. I have not tested the additions on Windows, Linux or Docker.
- There are no ready-made downloads. How I build the app and the details of each change are in [docs/nightly.md](docs/nightly.md) (in German).
- Use at your own risk. Please do not report problems with these additions to the OpenKNX team.

---

*The original README follows.*

# OpenKNX Suite

The OpenKNX Suite is a collection of tools for KNX and OpenKNX devices: the OpenKNX Editor, an alternative to the official ETS, the OpenKNX Device Manager for managing your OpenKNX devices, the OpenKNX Viewer for browsing KNX projects, and OpenKNX Virtual, a virtual KNX bus for testing. You can run it as one desktop program (OpenKNX Suite, with an installer on Windows) or as a Docker image.

**Read this in:** [English](README.en.md) · [Deutsch](README.de.md)

**License:** [EUPL-1.2](LICENSE) · [all licenses incl. third-party components](LICENSES.md)

**Trademarks:** KNX and ETS are trademarks of the KNX Association. OpenKNX is an independent project and is not affiliated with the KNX Association, which neither reviews nor supports the software. All other trademarks belong to their respective owners.
