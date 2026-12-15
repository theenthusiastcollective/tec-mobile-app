const fs = require('node:fs/promises');
const path = require('node:path');
const { IOSConfig, withDangerousMod, withInfoPlist, withXcodeProject } = require('expo/config-plugins');

module.exports = function withTecIOS(config) {
  config = withInfoPlist(config, mod => {
    mod.modResults.NSLocationWhenInUseUsageDescription =
      'Share your live location with nearby TEC members only while you choose to go live.';
    mod.modResults.UIBackgroundModes = [...new Set([...(mod.modResults.UIBackgroundModes || []), 'location'])];
    return mod;
  });

  config = withXcodeProject(config, mod => {
    const project = mod.modResults;
    const groupName = mod.modRequest.projectName;
    const group = project.findPBXGroupKey({ name: groupName }) || project.findPBXGroupKey({ path: groupName });
    if (!group) throw new Error('Could not locate the TEC iOS target group.');
    // Expo's target group is often a logical group with no directory of its own.
    const groupPath = (project.getPBXGroupByKey(group).path || '').replace(/^"|"$/g, '');
    const targetPath = path.posix.relative(groupPath || '.', groupName);
    IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
      filepath: path.posix.join(targetPath, 'TecMemberController.swift'), groupName, project
    });
    const resource = project.addResourceFile(path.posix.join(targetPath, 'TecMemberAssets'), {}, group);
    if (resource) project.pbxFileReferenceSection()[resource.fileRef].lastKnownFileType = 'folder';
    return mod;
  });

  return withDangerousMod(config, ['ios', async mod => {
    const { projectRoot, platformProjectRoot, projectName } = mod.modRequest;
    const target = path.join(platformProjectRoot, projectName);
    const assets = path.join(target, 'TecMemberAssets');
    const sources = path.join(projectRoot, 'plugins', 'tec-ios');
    const delegatePath = path.join(target, 'AppDelegate.swift');
    let delegate = await fs.readFile(delegatePath, 'utf8');
    if (!delegate.includes('TecPushNotifications.shared')) {
      const entry = '  var window: UIWindow?';
      if (!delegate.includes(entry)) throw new Error('Could not locate the TEC iOS application delegate.');
      delegate = delegate.replace(entry, `${entry}

  override func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    TecPushNotifications.shared.registered(token)
    super.application(application, didRegisterForRemoteNotificationsWithDeviceToken: token)
  }

  override func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    TecPushNotifications.shared.registrationFailed()
    super.application(application, didFailToRegisterForRemoteNotificationsWithError: error)
  }`);
      const launch = '    return super.application(application, didFinishLaunchingWithOptions: launchOptions)';
      if (!delegate.includes(launch)) throw new Error('Could not locate the TEC iOS launch hook.');
      delegate = delegate.replace(launch, `    TecPushNotifications.shared.install()\n${launch}`);
      await fs.writeFile(delegatePath, delegate);
    }
    const scenePath = path.join(target, 'SceneDelegate.swift');
    const marker = '// Extension point for config plugins.';
    let scene = await fs.readFile(scenePath, 'utf8');
    if (!scene.includes('TecMemberController()')) {
      if (!scene.includes(marker)) throw new Error('The Expo SceneDelegate template changed.');
      scene = scene.replace(marker, `override func scene(
    _ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let appWindow = UIWindow(windowScene: windowScene)
    appWindow.rootViewController = TecMemberController()
    window = appWindow
    (UIApplication.shared.delegate as? AppDelegate)?.window = appWindow
    appWindow.makeKeyAndVisible()
  }`);
      await fs.writeFile(scenePath, 'import UIKit\n' + scene);
    }
    await fs.copyFile(path.join(sources, 'TecMemberController.swift'), path.join(target, 'TecMemberController.swift'));
    await fs.rm(assets, { recursive: true, force: true });
    await fs.cp(path.join(projectRoot, 'member-preview'), assets, { recursive: true });
    await fs.copyFile(path.join(sources, 'bridge.js'), path.join(assets, 'ios-bridge.js'));
    const index = path.join(assets, 'index.html');
    const shell = await fs.readFile(index, 'utf8');
    const preview = /<script defer src="app\.js\?v=\d+"><\/script>/;
    if (!preview.test(shell)) throw new Error('Could not locate the TEC member shell entry.');
    await fs.writeFile(index, shell.replace('<html lang="en">', '<html lang="en" data-tec-platform="ios">')
      .replace(preview, '<script defer src="direct-messages.js"></script><script defer src="live-map.js"></script><script defer src="garage-sale.js"></script><script defer src="gallery-comments.js"></script><script defer src="member.js"></script>'));
    return mod;
  }]);
};
