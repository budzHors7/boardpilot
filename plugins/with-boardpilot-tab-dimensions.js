const fs = require('node:fs/promises');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

module.exports = function withBoardPilotTabDimensions(config) {
  return withDangerousMod(config, ['android', async (config) => {
    const values = path.join(config.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'values');
    await fs.mkdir(values, { recursive: true });
    // Material centers the menu inside the full-width bar when items reach this cap.
    await fs.writeFile(path.join(values, 'boardpilot-tab-dimens.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <dimen name="design_bottom_navigation_active_item_max_width">112dp</dimen>
</resources>
`);
    return config;
  }]);
};
