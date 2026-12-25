# URL Shortener

[![Live demo](https://img.shields.io/badge/demo-live-1b7f3b)](https://fidel-stack.github.io/url-shortener/)
![Python 3.10+](https://img.shields.io/badge/python-3.10%2B-3776ab?logo=python&logoColor=white)
![Flask 3.1](https://img.shields.io/badge/flask-3.1-444444?logo=flask&logoColor=white)
![SQLite](https://img.shields.io/badge/database-SQLite-0f80cc?logo=sqlite&logoColor=white)
[![MIT license](https://img.shields.io/badge/license-MIT-6e40c9)](LICENSE)

A small web API that turns long URLs into short links and counts the clicks on
each one. Built with Flask and SQLite, with no ORM.

**[Try the live demo](https://fidel-stack.github.io/url-shortener/)**: it runs
this repo's real Python code in your browser, so there is nothing to install.

[![The live demo after shortening a URL, showing the new short link and the API's JSON response](docs/screenshot.png)](https://fidel-stack.github.io/url-shortener/)

## Contents

- [Features](#features)
- [Setup](#setup)
- [Usage](#usage)
- [API reference](#api-reference)
- [Configuration](#configuration)
- [Tests](#tests)
- [Design notes](#design-notes)
- [Limitations](#limitations)
- [Project layout](#project-layout)
- [License](#license)

## Features

- **Short links:** random 7-character codes that redirect to the original URL.
- **Click stats:** every redirect is counted and can be looked up.
- **No duplicates:** the same URL always gets the same code.
- **Strict validation:** only well-formed `http` and `https` URLs are accepted.
- **JSON errors everywhere:** including unknown paths, wrong methods and
  server errors.
- **Built-in web page:** shorten URLs and look up stats at `/`, with no build
  step.

## Setup

You need Python 3.10 or newer.

```bash
git clone https://github.com/fidel-stack/url-shortener.git
cd url-shortener

python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt

flask --app "app:create_app()" run
```

The app is now at <http://127.0.0.1:5000>. The database file is created the
first time it starts.

## Usage

Open <http://127.0.0.1:5000> to use the web page, or call the API directly.

**Shorten a URL**

```console
$ curl -s -X POST http://127.0.0.1:5000/shorten \
    -H 'Content-Type: application/json' \
    -d '{"url": "https://example.com/landing?utm=x"}'
{"code":"xfyKFO5","url":"https://example.com/landing?utm=x"}
```

Your code will be different, because codes are random. Use it in the next two
commands.

**Follow the short link**

```console
$ curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' http://127.0.0.1:5000/xfyKFO5
302 https://example.com/landing?utm=x
```

**See its clicks**

```console
$ curl -s http://127.0.0.1:5000/stats/xfyKFO5
{"clicks":1,"code":"xfyKFO5","url":"https://example.com/landing?utm=x"}
```

## API reference

| Method | Path            | What it does                    | Success                           |
| ------ | --------------- | ------------------------------- | --------------------------------- |
| `POST` | `/shorten`      | Creates a short code for a URL  | `201` if new, `200` if it existed |
| `GET`  | `/<code>`       | Redirects to the original URL   | `302`                             |
| `GET`  | `/stats/<code>` | Returns the URL and its clicks  | `200`                             |
| `GET`  | `/health`       | Returns `{"status":"ok"}`       | `200`                             |
| `GET`  | `/`             | Serves the web page             | `200`                             |

`POST /shorten` takes a JSON object with one required field, `url`.

### Errors

Every error is JSON in the form `{"error": "..."}`.

| Status | When                                                            |
| ------ | --------------------------------------------------------------- |
| `400`  | The body is not a JSON object, or the URL is missing or invalid |
| `404`  | The short code or path does not exist                           |
| `405`  | The path does not allow that method                             |
| `413`  | The request body is over 16 KB                                  |
| `500`  | Something failed on the server (details go to its log only)     |

### Which URLs are accepted

A URL must start with `http://` or `https://`, include a host, and be at most
2048 characters. These are rejected with `400`:

- other schemes, such as `ftp:`, `javascript:`, `data:` and `mailto:`
- a missing scheme (`example.com`) or a missing host (`http:///path`)
- a username or password in the URL (`https://user:pass@example.com`)
- whitespace or control characters
- a malformed address or port

## Configuration

Both settings are optional environment variables.

| Variable      | Default        | Purpose                                                     |
| ------------- | -------------- | ----------------------------------------------------------- |
| `URLSHORT_DB` | `shortener.db` | Path of the SQLite file. Missing folders are created        |
| `FLASK_DEBUG` | off            | Set to `1` for auto-reload and the debugger while developing |

`URLSHORT_DB` must be a file path. `:memory:` is refused at startup, because
each request opens its own connection and would see an empty database.

## Tests

With the virtual environment active:

```bash
pytest
```

The 85 tests cover the endpoints, URL validation, error responses, click
counting, code collisions, SQL injection attempts and the live demo. Each test
that needs a database gets its own temporary file.

## Design notes

**One row per URL.** The `url` column has a unique index, so shortening the
same URL twice returns the same code. That also means its click count is shared
by everyone who shortened it. If two requests race, the database rejects the
second insert and both callers get the same code.

**302, not 301.** Browsers cache a 301 and stop asking the server, which would
make click counts too low. A 302 keeps them coming back.

**Random codes.** Codes use 7 characters from `A-Z`, `a-z` and `0-9` (about
4.4 trillion combinations), picked with Python's `secrets` module so they can't
be predicted. The database's primary key guarantees they are unique. If a code
is already taken, the app draws another, up to 10 times.

**SQL safety.** Every query is parameterized, and short codes are checked
against a strict pattern before any query runs.

**A demo with no server.** The [demo page](docs/) loads the `app/` folder into
the browser with [Pyodide](https://pyodide.org/) and sends requests through
Flask's test client. Links made there are saved in that browser only.

## Limitations

- There are no accounts, rate limits or link expiry, and no endpoint to delete
  a link.
- Anyone who has a short code can see its stats.
- `flask run` starts Flask's development server. Use a production WSGI server
  to host the app publicly.

## Project layout

```text
app/
  __init__.py            App factory, settings and /health
  routes.py              Endpoints and JSON error handlers
  shortener.py           URL validation and code generation
  db.py                  SQLite connection and schema
  static/index.html      Web page served at /
docs/                    Live demo, published with GitHub Pages
tests/
  conftest.py            Test fixtures
  test_api.py            API tests
  test_demo_bridge.py    Live demo tests
pyproject.toml           pytest settings
requirements.txt         Flask and pytest
LICENSE                  MIT license text
```

## License

Released under the [MIT License](LICENSE).
