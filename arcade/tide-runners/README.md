# Tide Runners

An original hovercraft race. The sea rises when the leader finishes laps one and two, and the best route changes with it:

- **Sandbars** block the way at low tide, can be crossed slowly at mid tide, and are open water at high tide.
- **Rock arches** are open at low tide, then flood and shut.
- **Beaches** start as slow sand and become fast water.
- **The glowing waterline** fills the Surge tank, and it moves with the tide.

There are three courses, five rivals and three difficulty levels, with keyboard and touch controls. Best times are saved in the browser.

## Files

There is no build step.

- `index.html`: page, menus and styles. Loads Three.js r128 from cdnjs.
- `js/sim.js`: rules, physics, courses and rival route planning. It has no browser code, so it can be tested in Node.
- `js/main.js`: graphics, input, sound and menus.

To add a course, add an entry to `COURSES` in `js/sim.js`. Check that rivals can finish it at every difficulty.

To play locally, run `npx serve .` from the site's root folder. Opening the file directly won't work, because browsers block JavaScript modules on `file://` pages.
