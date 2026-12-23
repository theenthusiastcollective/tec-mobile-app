module.exports = ({ config }) => {
  if (process.env.TEC_SOLO === '1') {
    return { ...config, name: 'TEC Test', updates: { ...config.updates, enabled: false } };
  }
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  if (!googleServicesFile) return config;

  return {
    ...config,
    android: { ...config.android, googleServicesFile },
  };
};
