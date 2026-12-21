# Third-party notices

## dsh-free-search (MIT License)

The keyless web-search relay in `legion/tools.py` (Bing → DuckDuckGo HTML → DuckDuckGo
Lite → SearXNG public instances, with Tavily first when a key is set) follows the
approach of dsh-free-search.

    MIT License — Copyright (c) 2026 dsh-free-search contributors

## three.js (MIT License)

Vendored at `legion/web/vendor/three.module.min.js` (and `three.core.min.js`).

    Copyright © 2010-2026 three.js authors

The license text is `legion/web/vendor/three-LICENSE.txt`.

## Fonts (SIL Open Font License)

Self-hosted subsets in `legion/web/fonts/`. License texts are in `legion/web/fonts/licenses/`.

- Newsreader — Copyright 2020 The Newsreader Project Authors
- Hanken Grotesk — Copyright 2021 The Hanken Grotesk Project Authors

## Runtime dependencies

httpx (BSD-3-Clause), PyYAML (MIT), FastAPI (MIT), Uvicorn (BSD-3-Clause). They are
installed from PyPI, not bundled.
