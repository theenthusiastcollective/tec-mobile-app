const {withInfoPlist} = require('expo/config-plugins');

// Purpose text only. The weather feature needs a foreground, one-shot fix.
module.exports = function withWeatherPurpose(config) {
  return withInfoPlist(config, mod => {
    mod.modResults.NSLocationWhenInUseUsageDescription =
      'Find the nearest weather station on your phone while TEC is open. Only Go Live shares your location with nearby TEC members when you choose it.';
    return mod;
  });
};
