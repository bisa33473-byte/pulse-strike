package cn.pulsestrike.localhost;
import android.app.*;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import android.webkit.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;

public class Host extends Activity {
 WebView game,engine;
 ServerSocket listener;
 final ExecutorService pool=new ThreadPoolExecutor(6,12,30,TimeUnit.SECONDS,new ArrayBlockingQueue<Runnable>(24));
 final int port=8787;
 volatile boolean stopped;
 protected void onCreate(Bundle b){
  super.onCreate(b);
  getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
  FrameLayout box=new FrameLayout(this);setContentView(box);
  box.setOnApplyWindowInsetsListener((v,i)->{v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;});
  engine=new WebView(this);box.addView(engine,1,1);
  game=new WebView(this);box.addView(game);
  game.setWebChromeClient(new WebChromeClient());
  game.setBackgroundColor(0xff0d1927);
  game.getSettings().setJavaScriptEnabled(true);game.getSettings().setDomStorageEnabled(true);
  game.getSettings().setAllowFileAccess(false);game.getSettings().setAllowContentAccess(false);
  game.setWebViewClient(new WebViewClient(){
   public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !r.getUrl().toString().startsWith("http://127.0.0.1:8787/");}
  });
  engine.getSettings().setJavaScriptEnabled(true);
  engine.setWebViewClient(new WebViewClient(){public void onPageFinished(WebView v,String url){
   v.evaluateJavascript("typeof localCommand==='function' && typeof Frontier==='object'",ok->{
    if(!"true".equals(ok)){fail("请更新 Android System WebView 或 Chrome，再重新启动。");return;}
    if(listener==null&&!stopped)new Thread(()->serve()).start();
   });
  }});
  engine.loadUrl("file:///android_asset/engine.html");
 }
 void fail(String reason){if(!stopped)new AlertDialog.Builder(this).setTitle("局域网启动失败").setMessage(reason).setPositiveButton("退出",(d,w)->finish()).show();}
 void serve(){
  try{
   listener=new ServerSocket();listener.setReuseAddress(true);listener.bind(new InetSocketAddress("0.0.0.0",port));
   runOnUiThread(()->{if(!stopped)game.loadUrl("http://127.0.0.1:8787/");});
   while(!stopped){
    Socket sk=listener.accept();
    try{pool.execute(()->respond(sk));}catch(RejectedExecutionException ex){sk.close();}
   }
  }catch(IOException e){runOnUiThread(()->fail("端口 8787 无法使用。请关闭其他主机程序后重试。"));}
 }
 static String addresses(){
  LinkedHashSet<String> ips=new LinkedHashSet<>();
  try{for(NetworkInterface n:Collections.list(NetworkInterface.getNetworkInterfaces()))
   for(InetAddress ip:Collections.list(n.getInetAddresses()))if(ip instanceof Inet4Address&&ip.isSiteLocalAddress())ips.add(ip.getHostAddress());
  }catch(Exception e){}
  return String.join(",",ips);
 }
 String line(InputStream in)throws IOException{
  StringBuilder b=new StringBuilder();
  while(b.length()<4096){int c=in.read();if(c<0)throw new EOFException();if(c==10)return b.toString().trim();if(c!=13)b.append((char)c);}
  throw new IOException();
 }
 void respond(Socket socket){
  try(Socket s=socket){
   InetAddress peer=s.getInetAddress();
   if(!peer.isLoopbackAddress()&&!peer.isSiteLocalAddress())return;
   s.setSoTimeout(6000);
   InputStream in=new BufferedInputStream(s.getInputStream());
   String[] req=line(in).split(" ");String path=req[1].split("[?]")[0];
   Map<String,String> h=new HashMap<>();
   for(int i=0;i<60;i++){String a=line(in);if(a.isEmpty())break;int p=a.indexOf(':');h.put(a.substring(0,p).toLowerCase(Locale.ROOT),a.substring(p+1).trim());}
   String host=h.get("host");
   if(!(s.getLocalAddress().getHostAddress()+":"+port).equals(host))return;
   byte[] body;String mime="application/json";int status=200;
   if("POST".equals(req[0])&&"/frontier".equals(path)&&"application/json".equals(h.get("content-type"))&&("http://"+host).equals(h.get("origin"))){
    int n=Integer.parseInt(h.get("content-length"));if(n<2||n>8192)return;
    byte[] buf=new byte[n];new DataInputStream(in).readFully(buf);
    String str=android.util.Base64.encodeToString(buf,android.util.Base64.NO_WRAP);
    ArrayBlockingQueue<String> result=new ArrayBlockingQueue<>(1);
    runOnUiThread(()->{if(!stopped)engine.evaluateJavascript("JSON.stringify(localCommand('"+str+"'))",r->{
     try{result.offer((String)new org.json.JSONTokener(r).nextValue());}
     catch(Exception e){result.offer("{\"error\":\"房主引擎异常，请更新 WebView\"}");}
    });});
    String reply=result.poll(6,TimeUnit.SECONDS);if(reply==null)return;
    body=reply.getBytes(UTF_8);
   }else if("GET".equals(req[0])&&path.matches("/[a-zA-Z0-9_./-]*")&&!path.contains("..")&&!path.startsWith("//")&&!path.contains("engine")){
    String key=path.equals("/")?"index.html":path.substring(1);
    if(key.equals("ips.json"))body=("\""+addresses()+"\"").getBytes(UTF_8);
    else{
     try(InputStream f=getAssets().open(key);ByteArrayOutputStream out=new ByteArrayOutputStream()){
      byte[] b=new byte[16384];int len;while((len=f.read(b))!=-1)out.write(b,0,len);body=out.toByteArray();
     }catch(IOException e){status=404;body=new byte[0];}
     mime=key.endsWith(".js")?"application/javascript":key.endsWith(".css")?"text/css":key.endsWith(".html")?"text/html":key.endsWith(".webp")?"image/webp":key.endsWith(".svg")?"image/svg+xml":key.endsWith(".png")?"image/png":"application/json";
    }
   }else return;
   OutputStream out=s.getOutputStream();
   out.write(("HTTP/1.1 "+(status==200?"200 OK":"404 Not Found")+"\r\nContent-Type: "+mime+"\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: "+body.length+"\r\n\r\n").getBytes(UTF_8));
   out.write(body);out.flush();
  }catch(Exception ignored){}
 }
 public void onBackPressed(){new AlertDialog.Builder(this).setTitle("停止局域网主机？").setMessage("退出将解散本机所有房间。").setNegativeButton("继续游戏",null).setPositiveButton("停止并退出",(d,w)->finish()).show();}
 protected void onDestroy(){stopped=true;try{if(listener!=null)listener.close();}catch(Exception ignored){}pool.shutdownNow();game.destroy();engine.destroy();super.onDestroy();}
}
