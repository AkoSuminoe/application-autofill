# Backup and restore

Before loading the first build with the fixed extension ID, open the existing extension's Options and choose **Backup → Export JSON**. Confirm the file exists in Downloads. Chrome associates storage with the extension ID. The first keyed build may open with an empty bank.

Load the new build, open Options, choose **Merge**, then **Import JSON** and select your export. Check your profile and saved choices. For subsequent builds use **Reload** at `chrome://extensions`. Removing an extension deletes its local storage. Use the same manifest key for builds that should share the ID. Use a separate Chrome profile to test a development build with independent data.

The extension writes changed profile and answer data into `Downloads/application-autofill/backup-YYYY-MM-DD.json`, at most once per 24 hours after a completed backup. Chrome must be running to write the file. Options shows the last completed download. An interrupted download is retried after 15 minutes. The JSON file contains personal answers in plain text and omits API keys. Restore it with **Backup → Merge → Import JSON**.
