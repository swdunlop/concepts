# concepts

A Go CLI, reusable Go packages (`okf` and `search`), and agent skills (`init-concepts`, `build-concepts`, `prune-concepts`) for maintaining an [Open Knowledge Format (OKF) v0.3](skills/init-concepts/references/open-knowledge-format.md) concept base in `./concepts/`.

## What's Inside

- **`concepts` CLI** ([`main.go`](main.go)) — reads, searches, indexes, verifies, and lints an OKF v0.3 bundle with a hard read-time trust boundary: reading commands show only human-accepted concepts (`verified.at >= generated.at` by a `human:<id>` actor) unless `-unverified` is explicitly passed.
- **`swdunlop.dev/concepts/okf`** ([`okf/`](okf/)) — OKF v0.3 document parser, trust-tier evaluation, `index.md` renderer, and bundle linter (only depends on `go.yaml.in/yaml/v3`).
- **`swdunlop.dev/concepts/search`** ([`search/`](search/)) — zero-dependency pure-Go Okapi BM25 (`k1=1.5`, `b=0.75`) blended with lexical token coverage and a title bonus, designed for small-to-medium corpora where frequent domain nouns break raw Okapi IDF.
- **Agent skills** ([`skills/`](skills/)) — copy directly into `~/.agents/skills/`:
  - [`init-concepts`](skills/init-concepts/SKILL.md) — scaffolds `concepts/index.md`, `concepts/log.md`, the verbatim OKF v0.3 spec, and a surgical `## Knowledge` section in `AGENTS.md`.
  - [`build-concepts`](skills/build-concepts/SKILL.md) — writes and amends concepts as code lands, preserves verification history, and surfaces `concepts pending` for explicit human review.
  - [`prune-concepts`](skills/prune-concepts/SKILL.md) — cuts dead wood and defensive "armor", leaving one-line git-anchored prune markers (`> Pruned YYYY-MM-DD at <hash>: ...`) and `status: deprecated` / `superseded_by` stubs.

## Installing

### CLI

```sh
go install swdunlop.dev/concepts@latest
```

### Agent Skills

Copy the three skill directories into your agent harness skills folder:

```sh
cp -r skills/init-concepts skills/build-concepts skills/prune-concepts ~/.agents/skills/
```

### Herdr Panel

[`herdr/`](herdr/) adds a **Concepts** panel to [Herdr](https://herdr.dev) through a personal layout and two mods. Link them into `~/.config/herdr-app` (on Linux and macOS alike), then show the layout once per host:

```sh
./herdr/install.sh
herdr-app do layout.switch --name concepts
```

## CLI Usage

```sh
concepts [list] [-dir concepts] [-unverified] [-deprecated] [-grep re]
concepts search [-dir concepts] [-unverified] [-deprecated] [-limit N] <query>...
concepts show [-dir concepts] [-unverified] <id>...
concepts pending [-dir concepts]
concepts verify [-dir concepts] -by human:<id> <id>...
concepts index [-dir concepts]
concepts lint [-dir concepts]
```

## Go Packages

### `swdunlop.dev/concepts/search`

```go
idx := search.New([]search.Entry[*Doc]{
    {Item: doc, ID: doc.Path, Title: doc.Title, Body: doc.Body, Weight: 1.0},
})
hits := idx.Search("datastar sse", 10, func(d *Doc) bool { return !d.Deprecated })
```

## Troubleshooting

### Herdr shows no Concepts button

The button appears only when the **focused pane's** folder (the same folder Herdr's Files and Changes panels show) or one of its parents up to the git repository root has `concepts/index.md`, and Herdr can run a `concepts` at least as new as the mods. Check, in order:

1. **The layout is showing.** `install.sh` doesn't switch layouts; run `herdr-app do layout.switch --name concepts`.
2. **`concepts` is on Herdr's PATH** (macOS especially). Herdr launched from Finder or the Dock doesn't get your shell's PATH, and it does not search `~/go/bin`, where `go install` puts `concepts`. Link it into a folder Herdr does search:

   ```sh
   ln -s ~/go/bin/concepts ~/.local/bin/concepts
   ```

3. **`concepts` is current.** The mods pass `-no-log`; an older binary rejects it and the button stays hidden. Reinstall with `go install swdunlop.dev/concepts@latest`.
4. **The pane's folder is the repository.** Herdr reports the folder of the pane's own shell. If that shell started in `~` and a nested shell or program changed into the repository, Herdr still sees `~`; focus a pane whose shell is in the repository.

## License

Copyright (c) 2026 Scott W. Dunlop `<swdunlop@gmail.com>`. Released under the [MIT License](LICENSE).
