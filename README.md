# Private Frame

A small browser. Summarize and Ask use a model you choose. uBlock Origin is included under its own license.

## Install

Download `Cowabunga-setup.zip` from the [latest release](https://github.com/scratchbrands-creator/cowabunga/releases/latest). Unzip the whole folder, so `Setup.bat` sits next to the `app` folder. Then double-click `Setup.bat`.

The zip includes `app\runtime\electron.exe`. GitHub's source download does not include that runtime, and Setup cannot install from the source download.

Setup asks where to install, whether Open URL should use Brave or Chrome, the start page, and where Ask should send the page. Leave the start page blank to open the built-in start page. Change that address if you want Cow to open somewhere else.

Local uses Ollama, usually at `http://127.0.0.1:11434`. Cloud uses any service that speaks the OpenAI API. The key is saved in `config.json` in the install folder.

Leave SearxNG blank unless you run a SearxNG server. Use Load on the sidebar to add another extension folder.
