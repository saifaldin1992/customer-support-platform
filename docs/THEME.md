# The look

The service comes with a neutral look. A platform gives it its own without touching the code: colours, typefaces, corners, icons and logo all live in one folder.

1. Copy `public/theme/` to a folder of your own, outside this repository if the look is private.
2. Change what you need. A file you leave out falls back to the neutral one.
3. Start the service with `THEME_DIR=/path/to/that/folder`.

| File | What it holds |
| --- | --- |
| `theme.css` | Every value the screens use, for day and night: colours, text sizes, corners, shadows |
| `fonts.css` | `@font-face` lines only. Put the `.woff2` files beside it |
| `icons.svg` | One `<symbol>` per icon. Keep the names. The file replaces the whole set, so a new version may need new icons in yours (the last four: `helper`, `block`, `report`, `announce`). `var(--live)` inside a drawing takes the second colour |
| `logo.svg` | Shown at the top of the side menu on a computer, on the main colour |
| `manifest.json`, `icon-192.png`, `icon-512.png` | The name and icon when someone adds the page to their phone's home screen |

File names use letters, digits and hyphens, and end in `css`, `svg`, `woff2`, `png` or `json`. Everything in the folder is public to anyone who opens the service.

Keep enough contrast when you choose colours: `--on-accent` on `--accent`, and each state's text on its ground, at 4.5 to 1 or more.

Kurdish headings use the text typeface, because many heading typefaces lack its letters. If yours has them, set `--font-head` again under `:lang(ckb)` in your `theme.css`.

## The chat bubble

The bubble on a store's page takes the same look. A store with its own colour, name and logo passes them, and its colour replaces the main one:

```js
SupportChat.open({ token, name: 'Store name', color: '#0e6b57', logo: 'https://store.example/logo.png' });
```

Text on that colour turns white or dark, whichever is easier to read, and the colour is darkened a little when neither is. The bubble stays light at night, because it sits on the store's own page.
