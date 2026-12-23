Private Frame setup

Download Cowabunga-setup.zip from the latest release, not GitHub's source download. Unzip the whole folder, so Setup.bat sits next to the app folder. Then double-click Setup.bat.

Setup asks where to install, Brave or Chrome, the start page, and where Ask should send the page.

Leave the start page blank to open the built-in start page. Change that address if you want Cow to open somewhere else. The choice is saved as "home" in config.json.

Local uses Ollama. The address is usually http://127.0.0.1:11434 and the model name is the one Ollama has installed.

Cloud uses any service that speaks the OpenAI API, including OpenAI and Open WebUI. The address looks like https://api.openai.com/v1 or http://your-host:3030/api. The key is stored in config.json inside the install folder.

Leave SearxNG blank unless you run a SearxNG server. Summarize and uBlock Origin are included. Use Load on the sidebar to add another extension folder.
