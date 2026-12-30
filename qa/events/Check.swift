import UIKit
import WebKit
@main class App: UIResponder, UIApplicationDelegate, WKScriptMessageHandler {
 var window:UIWindow?
 var web:WKWebView!
 let widths=[320,360,375,390,412,430,480]
 var n=0
 func application(_ application:UIApplication,didFinishLaunchingWithOptions options:[UIApplication.LaunchOptionsKey:Any]?=nil)->Bool{
   let win=UIWindow(frame:UIScreen.main.bounds);window=win
   let conf=WKWebViewConfiguration()
   conf.userContentController.add(self,name:"result")
   web=WKWebView(frame:win.bounds,configuration:conf)
   let root=UIViewController();root.view=web;win.rootViewController=root;win.makeKeyAndVisible()
   nextPage();return true
 }
 func nextPage(){
   if n==14{print("COMPLETE");fflush(stdout);return}
   let dir=Bundle.main.resourceURL!
   let url=URL(string:"check.html?w=\(widths[n%7])&large=\(n/7)",relativeTo:dir)!.absoluteURL
   web.loadFileURL(url,allowingReadAccessTo:dir)
 }
 func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage){
   print(message.body);fflush(stdout);n+=1
   DispatchQueue.main.asyncAfter(deadline:.now()+0.6){self.nextPage()}
 }
}
