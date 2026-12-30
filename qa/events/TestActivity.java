package club.tec.qa;
import android.app.Activity;
import android.os.Bundle;
import android.webkit.*;
public class TestActivity extends Activity {
  int i=0; int[] widths={320,360,375,390,412,430,480};
  WebView web;
  void nextPage(){
    if(i==14){android.util.Log.i("TecReport","COMPLETE");return;}
    web.loadUrl("file:///android_asset/check.html?w="+widths[i%7]+"&large="+i/7);
  }
  public void onCreate(Bundle b){
    super.onCreate(b);
    web=new WebView(this);web.setPadding(0,96,0,0);setContentView(web);
    web.getSettings().setJavaScriptEnabled(true);
    web.getSettings().setUseWideViewPort(true);
    web.setWebChromeClient(new WebChromeClient(){
      public void onReceivedTitle(WebView v,String title){
        if(title==null||!title.startsWith("TEC_RESULT "))return;
        android.util.Log.i("TecReport",title);
        i++;web.postDelayed(()->nextPage(),1400);
      }
      public boolean onConsoleMessage(ConsoleMessage m){android.util.Log.i("TecDebug",m.message());return true;}
    });
    nextPage();
  }
}
