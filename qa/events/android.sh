set -eu
cd qa/events
mkdir -p output classes assets
cp -R check.html android/* assets/
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
ls -l /dev/kvm || true
if [ ! -r /dev/kvm ] || [ ! -w /dev/kvm ]; then sudo setfacl -m u:"$(id -un)":rw /dev/kvm; fi
sdkmanager "system-images;android-35;google_apis;x86_64" "platforms;android-35" "build-tools;35.0.0" emulator > sdk.log || { tail sdk.log;exit 1; }
export ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$ANDROID_AVD_HOME"
echo no | avdmanager create avd -n test -k "system-images;android-35;google_apis;x86_64" --device pixel_6
avdfile=$(find "$HOME" -name test.ini -path "*/avd/*" -print -quit); test -n "$avdfile"; export ANDROID_AVD_HOME=$(dirname "$avdfile"); ls -l "$ANDROID_AVD_HOME"; emulator -list-avds
emulator -avd test -no-window -no-snapshot -no-audio -gpu swiftshader -no-boot-anim >emulator.log 2>&1 &
trap 'tail -15 emulator.log' EXIT
export PATH="$ANDROID_HOME/build-tools/35.0.0:$PATH"
lib="$ANDROID_HOME/platforms/android-35/android.jar"
echo '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="club.tec.qa"><uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/><application android:theme="@android:style/Theme.Material.NoActionBar"><activity android:name=".TestActivity" android:exported="true"/></application></manifest>' > AndroidManifest.xml
javac -source 8 -target 8 -classpath "$lib" -d classes TestActivity.java
d8 --min-api 26 --lib "$lib" --output . classes/club/tec/qa/*.class
aapt2 link -o raw.apk -I "$lib" --manifest AndroidManifest.xml -A assets
zip raw.apk classes.dex
zipalign 4 raw.apk test.apk
keytool -genkeypair -keystore temporary.jks -storepass android -keypass android -alias qa -keyalg RSA -dname CN=Test
apksigner sign --ks temporary.jks --ks-pass pass:android test.apk
timeout 110 adb wait-for-device
for i in {1..120}; do if adb shell getprop sys.boot_completed |grep -q 1;then break;fi;sleep 2;done
adb install test.apk
adb shell am start -n club.tec.qa/.TestActivity
for i in {1..100};do
 adb logcat -d -s TecReport:I TecDebug:I AndroidRuntime:E >output/android.log
 if grep -q COMPLETE output/android.log; then break; fi
 for mark in $(grep "TEC_RESULT" output/android.log | awk '{print $8 "-" $9}');do if [ ! -f "output/view-$mark.png" ];then adb exec-out screencap -p >"output/view-$mark.png";fi; done
 sleep 1
done
cat output/android.log
test "$(grep -o 'TEC_RESULT .* PASS' output/android.log | sort -u | wc -l)" -eq 14
