const fs = require('node:fs/promises');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');

module.exports = function withTecPreview(config) {
  if (process.env.TEC_MEMBER_PREVIEW !== '1') return config;

  const activityName = 'com.teccarclub.preview.MemberPreviewActivity';
  const messagingService = 'com.teccarclub.preview.AnnouncementMessagingService';
  const solo = process.env.TEC_SOLO === '1';
  const mapsKey = !solo && process.env.TEC_LIVE_MAP_ANDROID === '1' && process.env.TEC_GOOGLE_MAPS_ANDROID_KEY?.trim();
  config = withAppBuildGradle(config, mod => {
    // Separate install and app storage while keeping the R class in the original namespace.
    if (solo) {
      const block = /defaultConfig\s*\{/;
      if (!block.test(mod.modResults.contents)) throw new Error('Missing Android defaultConfig');
      mod.modResults.contents = mod.modResults.contents.replace(block, match =>
        match + '\n        applicationIdSuffix ".solo"');
    }
    const libraries = [
      'com.google.firebase:firebase-messaging:26.0.2',
      'androidx.webkit:webkit:1.14.0',
      'com.google.android.gms:play-services-maps:20.1.0',
    ];
    const missing = libraries.map(library => `implementation("${library}")`)
      .filter(line => !mod.modResults.contents.includes(line));
    if (missing.length) {
      const dependencies = /^dependencies\s*\{/m;
      if (!dependencies.test(mod.modResults.contents)) throw new Error('Android app Gradle dependencies were not found');
      mod.modResults.contents = mod.modResults.contents.replace(dependencies, match =>
        match + '\n    ' + missing.join('\n    '));
    }
    return mod;
  });
  config = withAndroidManifest(config, mod => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    if (mapsKey) AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, 'com.google.android.geo.API_KEY', mapsKey);
    else app['meta-data'] = app['meta-data']?.filter(item => item.$['android:name'] !== 'com.google.android.geo.API_KEY');
    AndroidConfig.Permissions.addPermission(mod.modResults, 'android.permission.POST_NOTIFICATIONS');
    app.service ||= [];
    if (process.env.TEC_LIVE_MAP_ANDROID === '1') {
      for (const permission of ['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION','FOREGROUND_SERVICE','FOREGROUND_SERVICE_LOCATION']) {
        AndroidConfig.Permissions.addPermission(mod.modResults, 'android.permission.' + permission);
      }
      const liveService = 'com.teccarclub.preview.LiveMapService';
      if (!app.service.some(item => item.$['android:name'] === liveService)) {
        app.service.push({$: {'android:name':liveService,'android:exported':'false','android:foregroundServiceType':'location'}});
      }
    }
    if (!solo && !app.service.some(item => item.$['android:name'] === messagingService)) {
      app.service.push({
        $: {'android:name':messagingService,'android:exported':'false'},
        'intent-filter': [{action:[{$:{'android:name':'com.google.firebase.MESSAGING_EVENT'}}]}]
      });
    }
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, 'firebase_messaging_auto_init_enabled', 'false');
    if (app.activity.some(item => item.$['android:name'] === activityName)) return mod;
    const main = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults);
    const filters = main['intent-filter'] || [];
    const launches = filter => filter.action?.some(a => a.$['android:name'] === 'android.intent.action.MAIN')
      && filter.category?.some(c => c.$['android:name'] === 'android.intent.category.LAUNCHER');
    if (!filters.some(launches)) throw new Error('Could not find Android launcher intent');
    main['intent-filter'] = filters.filter(item => !launches(item));
    app.activity.push({
      $: {
        'android:name': activityName,
        'android:exported': 'true',
        'android:launchMode': 'singleTop',
        'android:screenOrientation': 'portrait',
        'android:windowSoftInputMode': 'adjustResize',
        'android:theme': '@android:style/Theme.Material.NoActionBar'
      },
      'intent-filter': [...filters.filter(launches), {
        $: {'android:autoVerify': 'true'},
        action: [{$: {'android:name': 'android.intent.action.VIEW'}}],
        category: ['DEFAULT', 'BROWSABLE'].map(name => ({$: {'android:name': 'android.intent.category.' + name}})),
        data: [{$: {'android:scheme': 'https', 'android:host': 'teccarclub.com', 'android:path': '/android/reset'}}],
        'uri-relative-filter-group': [{
          $: {'android:allow': 'true'},
          data: [{$: {'android:path': '/'}}, {$: {'android:fragmentPrefix': 'email-confirm/'}}]
        }]
      }]
    });
    if (solo) app.activity.find(a => a.$["android:name"] === activityName)["intent-filter"] = filters.filter(launches);
    return mod;
  });

  return withDangerousMod(config, ['android', async mod => {
    const root = mod.modRequest.projectRoot;
    const main = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main');
    const codeDir = path.join(main, 'java', 'com', 'teccarclub', 'preview');
    const assets = path.join(main, 'assets', 'member-preview');
    const drawables = path.join(main, 'res', 'drawable');
    await fs.mkdir(codeDir, { recursive: true });
    await fs.copyFile(path.join(__dirname, 'tec-preview', 'MemberPreviewActivity.java'),
      path.join(codeDir, 'MemberPreviewActivity.java'));
    await fs.copyFile(path.join(__dirname, 'tec-preview', 'AnnouncementMessagingService.java'),
      path.join(codeDir, 'AnnouncementMessagingService.java'));
    await fs.copyFile(path.join(__dirname, 'tec-preview', 'LiveMapService.java'),
      path.join(codeDir, 'LiveMapService.java'));
    await fs.copyFile(path.join(__dirname, 'tec-preview', 'TecGoogleMap.java'),
      path.join(codeDir, 'TecGoogleMap.java'));
    await fs.copyFile(path.join(__dirname, 'tec-preview', 'TecMapControls.java'),
      path.join(codeDir, 'TecMapControls.java'));
    await fs.mkdir(drawables, { recursive: true });
    await fs.copyFile(path.join(__dirname, 'tec-preview', 'res', 'drawable', 'ic_tec_announcement.xml'),
      path.join(drawables, 'ic_tec_announcement.xml'));
    await fs.copyFile(path.join(__dirname, 'tec-preview', 'res', 'drawable', 'ic_live_map_shrink.xml'),
      path.join(drawables, 'ic_live_map_shrink.xml'));
    await fs.rm(assets, { recursive: true, force: true });
    await fs.cp(path.join(root, 'member-preview'), assets, { recursive: true });
    const shell = await fs.readFile(path.join(assets, 'index.html'), 'utf8');
    await fs.writeFile(path.join(assets, 'member.html'), shell.replace(
    '<script defer src="app.js?v=12"></script>',
    '<script defer src="direct-messages.js"></script><script defer src="live-map.js"></script><script defer src="garage-sale.js"></script><script defer src="conditions.js"></script><script defer src="member.js"></script>'
  ));
    return mod;
  }]);
};
