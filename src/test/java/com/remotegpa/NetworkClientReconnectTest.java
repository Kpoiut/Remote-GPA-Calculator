package com.remotegpa;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.remotegpa.client.NetworkClient;
import org.junit.jupiter.api.Test;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.List;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.*;

class NetworkClientReconnectTest {
    private static ServerSocket listen() throws IOException {
        ServerSocket server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
        server.setSoTimeout(3000);
        return server;
    }

    private static JsonObject read(BufferedReader in) throws IOException {
        return JsonParser.parseString(in.readLine()).getAsJsonObject();
    }

    @Test
    void retriesSimulationOnceWithSameSessionAfterLostReply() throws Exception {
        try (ServerSocket server = listen();
             NetworkClient client = new NetworkClient("127.0.0.1", server.getLocalPort())) {
            FutureTask<Boolean> simulation = new FutureTask<>(() -> {
                assertTrue(client.login("test", "test").isSuccess());
                return client.simulateTarget(3.1, 30, 30, 3.6).isSuccess();
            });
            new Thread(simulation).start();
            JsonObject original;
            try (Socket first = server.accept()) {
                first.setSoTimeout(3000);
                BufferedReader in = new BufferedReader(new InputStreamReader(first.getInputStream(), UTF_8));
                assertEquals("LOGIN", read(in).get("action").getAsString());
                first.getOutputStream().write("""
                    {"status":"SUCCESS","code":200,"data":{"sessionToken":"abc","studentId":"test","fullName":"Test"}}
                    """.getBytes(UTF_8));
                original = read(in);
                assertEquals("SIMULATE_TARGET", original.get("action").getAsString());
                assertEquals("abc", original.get("token").getAsString());
                // Drop the connection before replying.
            }
            try (Socket second = server.accept()) {
                second.setSoTimeout(3000);
                assertEquals(original, read(new BufferedReader(new InputStreamReader(second.getInputStream(), UTF_8))));
                second.getOutputStream().write("""
                    {"status":"SUCCESS","code":200,"data":{}}
                    """.getBytes(UTF_8));
            }
            assertTrue(simulation.get(3, TimeUnit.SECONDS));
        }
    }

    @Test
    void doesNotReplaySaveWhenAcknowledgementIsLost() throws Exception {
        try (ServerSocket server = listen();
             NetworkClient client = new NetworkClient("127.0.0.1", server.getLocalPort())) {
            FutureTask<IOException> save = new FutureTask<>(() ->
                assertThrows(IOException.class, () -> client.saveRecord("HK1", List.of())));
            new Thread(save).start();
            try (Socket first = server.accept()) {
                first.setSoTimeout(3000);
                JsonObject request = read(new BufferedReader(new InputStreamReader(first.getInputStream(), UTF_8)));
                assertEquals("SAVE_RECORD", request.get("action").getAsString());
            }
            assertNotNull(save.get(3, TimeUnit.SECONDS));
            assertFalse(client.isConnected());
            server.setSoTimeout(300);
            assertThrows(SocketTimeoutException.class, server::accept);
        }
    }
}
