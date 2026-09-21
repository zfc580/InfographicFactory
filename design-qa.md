# Sage Paper Studio — design QA

## Reference and evidence

- Source visual truth: `docs/screenshots/sage-reference.png`, the first displayed ideation image selected by the user, 1487 × 1058 pixels.
- Final desktop implementation: `docs/screenshots/sage-desktop.png`, 1482 × 1055 pixels, captured from the rendered local app at a 1487 × 1058 CSS viewport.
- The browser capture differs by less than 0.4% in pixel dimensions; comparisons use aligned content regions without attributing that small capture-scale difference to CSS drift. Both are full app viewports without browser chrome; neither is a doubled-density image.
- Mobile: `docs/screenshots/sage-mobile.png` and `docs/screenshots/sage-mobile-editor.png`, viewport captures at 390 × 844 CSS pixels. A stitched full-page capture was replaced with viewport evidence because it duplicated fixed navigation during capture; the live DOM has one action bar.
- State: custom content, manual pages, five Mid-Autumn sample pages, third page selected, text source, GPT IMAGE 2, 3:4, 1K. The implementation screenshot uses an isolated test account and its actual remaining test balance, not the mock's illustrative 100 points. Page body is deliberately shorter than the generated reference copy; no unsupported regional customs were copied into shipped content.
- Full-view comparison: reference and implementation were opened together in the same image comparison tool call, before and after fixes. At original resolution the labels, body text, state controls and footer are readable; an additional cropped desktop comparison was unnecessary. Mobile top and editor/footer are separately captured and inspected.

## Comparison history and fixes

1. **P2 — Settings caused excessive page height.** Expanded model/resolution cards pushed the action controls below the desktop viewport. Replaced custom-mode settings with compact native selects, matching the reference hierarchy. The standard preset controls remain functional. Final screenshot shows all four settings and the style illustration.
2. **P2 — Footer could be clipped on desktop.** Kept the generation action bar visible with desktop sticky positioning. Final viewport has both generation buttons fully visible.
3. **P2 — Mobile footer overlapped bottom navigation.** Desktop sticky behavior obscured the primary button on mobile. Switched mobile actions to normal document flow, retained bottom safe space, and verified the bottom viewport: both actions are visible above navigation. Settings and empty-results navigation were also exercised.
4. **P2 — Upload mode still exposed empty text editing.** The page editor now stays hidden until a file has been imported, while direct text mode displays the editor. Browser inspection confirms upload visible, empty editor hidden, auto textarea hidden after selecting file source.
5. **P2 — Secondary text contrast.** The initial muted color had 3.74:1 contrast on the panel. Darkened the semantic muted text token to `#59675d`; primary text and buttons retain clear contrast. Primary-button ink/background contrast was measured at 6.58:1.

## Required fidelity surfaces

- **Typography:** native Segoe UI / Microsoft YaHei stack, 14px regular UI, 16px editable body text, stronger section and page headings. Title wrapping is bounded in the outline. Native CJK text is clear at desktop and mobile sizes.
- **Spacing/layout:** outline / editor / settings composition follows the selected reference. Separators group the source controls and writing areas. On narrower desktops settings move below editing; on phones outline becomes horizontally scrollable and the existing content/settings/results navigation remains available.
- **Colors/tokens:** warm gray canvas, warm paper panels, sage selected states and forest green actions replace glaring white surfaces. Shared original CSS now uses the surface token for formerly white controls.
- **Image fidelity:** actual ImageGen assets are used for the moonlit courtyard style example and subtle landscape. The right image is explicitly labelled as a style example, not a generated result. Phosphor supplies the plant and copy icons; no substitute CSS drawings were created.
- **Copy/content:** source options explicitly say choose one. Manual pages say one page equals one image; auto mode retains the <=500-character rule. Titles, body and visual directions are distinct. Real account/history controls are retained rather than reproducing illustrative account UI. The existing selectable image styles are preserved rather than claiming a new image preset exists.

## Interaction verification

- Imported five short pages in one paste; displayed five outline items and 50-point total cost.
- Whole-set mock generation returned five images and deducted 50 test points.
- Edited and regenerated the third page; deducted ten further test points; first, second, fourth and fifth image results remained unchanged.
- Refreshed and recovered the five-page session draft and edited third-page text.
- Switched mutually exclusive file/text sources; switched auto/manual modes without losing manual pages.
- Used native keyboard input to change count from five to six and back; zero was rejected and previous count restored. Programmatic `fill` alone does not emit the native number-field change event in the browser adapter, so the count check used actual key events.
- Moved the third page up and back down; confirmed titles and order.
- Switched to Z Image Turbo: five-image cost became ten points; switched back to GPT IMAGE 2.
- Entered 357 characters in auto mode: one selected image, ten-point cost.
- Mobile 390px: no horizontal document overflow, settings and results views accessible, generation buttons unobstructed.
- Browser console checked: no JavaScript errors during final tested flows.
- `npm test`: 15 groups passed, with temporary isolated databases. `git diff --check` passed.

## Follow-up polish and limits

- P3: the generated landscape is subtly rectangular rather than the reference's borderless wash; the core palette and image placement are preserved.
- Minor account navigation and copy differences intentionally preserve real product behavior.
- No live paid image request was made in this iteration. Provider availability, generated Chinese text accuracy and exact cross-image illustration consistency remain outside mock validation.

## Implementation checklist

- [x] Selected visual target resolved and compared.
- [x] Core source, page-editing, generation and retry paths implemented.
- [x] Desktop and mobile P2 issues fixed and recaptured.
- [x] Source asset files and icon license stored in the project.
- [x] Isolated tests passed; live local app retained for handoff.

final result: passed
