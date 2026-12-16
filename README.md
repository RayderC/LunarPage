# LunarPage

**Self-hosted ebook library.** Read, organise and collect your EPUBs and PDFs on your own server: a reader in the browser, your progress and highlights everywhere, shelves and reading lists, reading stats, an OPDS feed for reading apps, and a way to find and download new books.

---

## Features

- **Reads your folder where it is.** Point it at a folder of EPUBs and PDFs (any layout). Titles, authors, series, descriptions and covers come from the books themselves; changes are picked up every 30 minutes, or with **Scan now**. Books added through LunarPage go in as `Author/Title by Author.epub`
- **EPUB reader**: pages or scrolling, four themes (light, sepia, dark, black), font, size, spacing, margins and alignment; contents, search in the book, bookmarks, highlights in four colours with notes; time left in the chapter and the book. Your place is kept to the sentence and follows you between devices
- **PDF reader**: fit to width or page, zoom, contents, jump to a page
- **Per person**: progress, want to read, ratings and reviews, collections and ordered reading lists, highlights. Admins choose which libraries each person sees
- **Stats**: hours read, books finished, streaks, a year of reading days, the authors you read most
- **Find books**: searches Anna's Archive (or Library Genesis when Anna's shows a bot check), groups copies of the same book, prefers your language and EPUB, checks each file's md5 and tries the next copy if one fails. Downloads can go through a VPN proxy
- **Upload** EPUBs and PDFs from the browser, any size (sent in pieces, resumes after a dropped connection)
- **Edit details** by hand or fill them in from Open Library, including a better cover
- **Follow authors** and get a push notification when a new book by them arrives
- **OPDS** for KOReader, Moon+ Reader, Thorium, Panels and others, signed in with a personal key (so Amethyst accounts without a password work too)
- **Import from Kavita**: reading progress, ratings, want to read, collections and reading lists, into accounts that already exist here (no accounts are made)
- **Amethyst sign-in**, nightly database backups with restore, update notices, installable as an app

---

## Install (Docker)

```yaml
services:
  lunarpage:
    image: rayderc/lunarpage:latest
    container_name: lunarpage
    restart: always
    ports:
      - 7110:7110
    volumes:
      - ./config:/config     # database, covers, backups
      - ./EBooks:/EBooks     # your books
```

Open `http://<server>:7110`. The first visit makes the admin account. Accounts are only ever made by an admin.

| Variable | Default | |
|---|---|---|
| `DATABASE_PATH` | `/config/lunarpage.db` | Covers are kept in `covers/` beside it |
| `BOOKS_DIRECTORY` | `/EBooks` | The first library. Add more under **Admin → Libraries** |
| `BOOK_LANGUAGE` | `English` | Search results in this language come first |
| `KAVITA_DB` | `/kavita/kavita.db` | Kavita's database, for the import. Mount Kavita's config folder read-only |
| `SESSION_COOKIE_SECURE` | per request | `true` behind HTTPS |

---

## Reading apps (OPDS)

**Settings → Reading apps** shows your address and key. Add an OPDS catalog in the app:

- `https://<server>/opds` with your username and key (or your password), or
- `https://<server>/opds/k/<key>` for apps that can't sign in

The catalog has Continue reading, Recently added, Want to read, All books, Authors, Series, your shelves, and search.

---

## Development

```bash
git clone https://github.com/RayderC/LunarPage.git
cd LunarPage
npm install
npm run dev        # http://localhost:7110
npm test
```

Requires Node.js 20+. PDF covers and page counts need poppler (`pdfinfo`, `pdftoppm`), which the Docker image has.

## Stack

Next.js 16 · React 19 · TypeScript · SQLite (`better-sqlite3`) · iron-session · yauzl + cheerio for EPUBs · pdf.js for PDFs

## License

MIT
