# Harjavalta 3D Coastline Explorer

An interactive 3D visualization of the changing coastline around Harjavalta, Satakunta, Finland, between 3500 and 1500 BC.

The project explores the relationship between terrain, changing water levels, postglacial land uplift and archaeological sites.

This is a research-oriented visualization under development. Scientific validation is ongoing.

## Features

- Interactive 3D terrain based on Finnish National Land Survey elevation data.
- 10 m terrain resolution derived from the original 2 m elevation model.
- Dynamic water levels and paleoshorelines.
- Modern river geometries, including Kokemäenjoki.
- Interactive timeline from 3500 to 1500 BC.
- Navigation to 29 archaeological sites.
- Terrain, Coast, Uplift and Deep Time views.
- Desktop and mobile support.

## Technology

The application runs directly in a modern web browser. It requires no backend or build process.

**Visualization**
- HTML, CSS and JavaScript
- Three.js r128
- WebGL and custom GLSL shaders
- JSON, GZIP and WebP

**Data preparation**
- Python
- NumPy
- Rasterio
- Pillow
- GeoPandas
- Custom scripts in Google Colab notebooks

**Hosting**
- GitHub Pages

## Data sources

- **National Land Survey of Finland (Maanmittauslaitos):** Elevation Model 2 m (*Korkeusmalli 2 m*).
- **National Land Survey of Finland:** Topographic Database (*Maastotietokanta*, 2025), river polygons (*virtavesialue*).
- **CSC Paituli:** Distribution service for the elevation and topographic datasets.
- **Finnish Heritage Agency (Museovirasto):** Ancient Relics Register (*Muinaisjäännösrekisteri / Kyppi*).
- Archaeological research literature referenced within the application.

Elevation data have been downsampled to 10 m. River polygons have been rasterized to the same grid. Terrain lighting textures have been generated from elevation data.

Detailed source information, attributions and licence information are provided within the application.

## Running locally

Most users can open the project directly through GitHub Pages. No installation or downloads are required.

For those interested in local testing, the viewer supports a manual data loader or a local web server. Structure is not currently optimal. Familiarity with local web hosting is recommended. Internet access is required to load Three.js.


## Security and dependencies

The application uses a minimal set of external dependencies.

Styling uses plain CSS in a separate stylesheet, without external CSS frameworks.

Three.js is version-pinned and protected using Subresource Integrity (SRI). Styling uses plain CSS in a separate stylesheet, without external CSS frameworks.

Terrain assets are preprocessed and served as static files. Data processing is separate from the browser application.

## Design acknowledgement

Layout and visual styling adapted from *Lake Bonneville* by Brian Busch, 30 Day Map Challenge 2026.

https://buschbrian.github.io/projects/lake-bonneville/

Brian Busch's visualization was the principal reference for the visual design, arrangement of map elements and interactive presentation.

The Harjavalta project uses Finnish elevation data, river geometries and archaeological records, with separately developed data-processing workflows and Harjavalta-specific visualization functionality.

## Development

AI services have been used under human guidance throughout development, including:

- ChatGPT — GPT-6.2 Sol and GPT-6.3 Astra
- Google Gemini — Neon

AI-assisted development has included implementation, interface design, custom Python scripts, Google Colab notebooks, debugging, technical review and security hardening.

## Future development

- Integration and validation of GLARE land uplift data.
- Independent scientific validation.
- Further mobile performance optimization.
- Improved shoreline and terrain detail.
- Selective loading of higher-resolution terrain when zooming in.

The original 2 m MML elevation data are retained as the master dataset. Selective loading of higher-resolution terrain could provide sharper islands, ridges and shorelines without requiring every visitor's device to process all 54 million original elevation samples simultaneously.

## Licence

See the accompanying `LICENSE` file for project licensing information.

Third-party software and geospatial datasets remain subject to their respective licences and terms of use.
