import javax.net.ssl.*;
import java.io.IOException;
import java.net.*;
import java.util.concurrent.Semaphore;

/** Only the local Tailscale forwarder should connect here. Authenticate before opening GPA. */
public final class GpaGateway {
    private static final InetAddress LOCAL = InetAddress.getLoopbackAddress();
    private static final Semaphore SLOTS = new Semaphore(32);

    public static void main(String[] args) throws IOException {
        try (SSLServerSocket listener = (SSLServerSocket) SSLServerSocketFactory.getDefault()
                .createServerSocket(18888, 32, LOCAL)) {
            listener.setEnabledProtocols(new String[]{"TLSv1.3"});
            listener.setNeedClientAuth(true);
            System.out.println("GPA bridge ready on " + listener.getLocalSocketAddress() + " (mutual TLS)");
            while (true) {
                SSLSocket incoming = (SSLSocket) listener.accept();
                if (!SLOTS.tryAcquire()) {
                    incoming.close();
                    continue;
                }
                new Thread(() -> relay(incoming)).start();
            }
        }
    }

    private static void relay(SSLSocket incoming) {
        try (incoming; Socket gpa = new Socket()) {
            incoming.setSoTimeout(10000);
            incoming.startHandshake();
            gpa.connect(new InetSocketAddress(LOCAL, 8888), 3000);
            incoming.setSoTimeout(40000);
            gpa.setSoTimeout(40000);
            System.out.println(java.time.LocalDateTime.now() + " Authenticated client connected to GPA");
            new Thread(() -> copy(incoming, gpa)).start();
            copy(gpa, incoming);
        } catch (IOException ignored) {
            // Do not open a GPA connection for unauthenticated requests.
        } finally {
            SLOTS.release();
        }
    }

    private static void copy(Socket from, Socket to) {
        try (from; to) {
            from.getInputStream().transferTo(to.getOutputStream());
        } catch (IOException ignored) {
            // The other direction may already have closed the socket.
        }
    }
}
