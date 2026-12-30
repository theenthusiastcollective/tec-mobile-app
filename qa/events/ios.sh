set -eu
cd qa/events
mkdir -p output Check.app
cp -R check.html ios/* Check.app/
id=$(xcrun simctl list devices available -j | python3 -c 'import sys,json;print(next(x["udid"] for k,v in json.load(sys.stdin)["devices"].items() for x in v if x["name"].startswith("iPhone")))')
xcrun simctl boot "$id"
sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun swiftc -parse-as-library -swift-version 5 -sdk "$sdk" -target "$(uname -m)-apple-ios16.0-simulator" Check.swift -o Check.app/Check
cat >Check.app/Info.plist <<'PLIST'
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>club.tec.qa</string><key>CFBundleName</key><string>Check</string><key>CFBundleExecutable</key><string>Check</string><key>CFBundleVersion</key><string>1</string><key>CFBundlePackageType</key><string>APPL</string><key>UILaunchScreen</key><dict/></dict></plist>
PLIST
codesign --force --sign - Check.app
xcrun simctl bootstatus "$id" -b
xcrun simctl install "$id" Check.app
xcrun simctl launch --console "$id" club.tec.qa > output/ios.log 2>&1 &
for i in {1..115};do
 if grep -q COMPLETE output/ios.log; then break; fi
 for mark in $(grep "TEC_RESULT" output/ios.log | awk '{print $2 "-" $3}');do if [ ! -f "output/view-$mark.png" ];then xcrun simctl io "$id" screenshot "output/view-$mark.png";fi;done
 sleep 1
done
cat output/ios.log
test "$(grep -c 'TEC_RESULT .* PASS' output/ios.log)" = 14
