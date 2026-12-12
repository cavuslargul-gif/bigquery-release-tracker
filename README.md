# BigQuery Release Notes Viewer

A lightweight web application built with **Python Flask** and **plain vanilla HTML, CSS, and JavaScript** that fetches and displays the official [Google Cloud BigQuery Release Notes Atom feed](https://docs.cloud.google.com/feeds/bigquery-release-notes.xml).

<img width="1490" height="1247" alt="image" src="https://github.com/user-attachments/assets/a13e01dc-b329-453a-942e-f956a9d65f3e" />

> Built as part of the **Google Antigravity CLI Codelab**.

## Features

- **Live Atom feed fetching & parsing**: Splits each daily release note entry into individual, categorized updates (`Feature`, `Security`, `Changed`, `Fixed`, `Deprecated`, etc.) with sanitized HTML and clickable documentation links.
- **Refresh button with loading spinner**: Re-fetches the latest feed on demand without reloading the page.
- **Select any specific update & Tweet**: Click any update card (or its **Tweet** button) to open a pre-drafted Tweet in the composer panel, customize the text, toggle `#BigQuery #GoogleCloud` hashtags, pick the attached URL (release note anchor or doc link), check X's 280-character limit (accounting for t.co URL length), and post directly via X's Tweet intent or copy to clipboard.
- **Instant search & category filters**: Filter release notes by keyword or category chip.

## Setup & Run

```powershell
# 1. Create and activate a virtual environment (already created as .venv)
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Install Flask
pip install -r requirements.txt

# 3. Start the Flask server
python app.py
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000) in your browser.

## Run Tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```
