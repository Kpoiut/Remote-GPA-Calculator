package com.remotegpa.client;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonSyntaxException;
import com.remotegpa.common.CourseDTO;
import com.remotegpa.common.GpaResultDTO;
import com.remotegpa.common.ProtocolConstants;
import com.remotegpa.common.Request;
import com.remotegpa.common.Response;
import com.remotegpa.common.SemesterRecordDTO;
import com.remotegpa.common.SimulationResultDTO;
import com.remotegpa.common.TranscriptDTO;

import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.Closeable;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * TCP Socket client speaking NDJSON over a persistent connection.
 * All calculation requests are sent to the Server; NO GPA computation happens locally.
 */
public class NetworkClient implements Closeable {

    private final String host;
    private final int port;
    private final Gson gson = new Gson();

    private Socket socket;
    private BufferedReader reader;
    private BufferedWriter writer;
    private long lastActivityNanos;

    private String sessionToken;
    private String studentId;
    private String fullName;

    public NetworkClient(String host, int port) {
        this.host = host;
        this.port = port;
    }

    public NetworkClient() {
        this(ProtocolConstants.DEFAULT_HOST, ProtocolConstants.DEFAULT_PORT);
    }

    public synchronized void connect() throws IOException {
        if (isConnected()) {
            return;
        }
        socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(host, port), 5_000);
            socket.setSoTimeout(ProtocolConstants.SOCKET_TIMEOUT_MS);
            if (Boolean.getBoolean("gpa.tls")) {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                SSLSocket secure = (SSLSocket) factory.createSocket(socket, host, port, true);
                socket = secure;
                SSLParameters parameters = secure.getSSLParameters();
                parameters.setEndpointIdentificationAlgorithm("HTTPS");
                secure.setSSLParameters(parameters);
                secure.startHandshake();
            }
            reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            writer = new BufferedWriter(new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8));
            lastActivityNanos = System.nanoTime();
        } catch (IOException e) {
            close();
            throw e;
        }
    }

    public synchronized boolean isConnected() {
        return socket != null && socket.isConnected() && !socket.isClosed();
    }

    public synchronized Response sendRequest(Request request) throws IOException {
        // Renew before the server's idle deadline, including before a non-repeatable write.
        if (isConnected() && System.nanoTime() - lastActivityNanos >=
                TimeUnit.MILLISECONDS.toNanos(ProtocolConstants.SOCKET_TIMEOUT_MS - 1_000)) {
            close();
        }
        // A lost reply does not mean a save or registration failed. Never replay those.
        boolean retry = canReplay(request.getAction());
        while (true) {
            connect();
            try {
                return exchange(request);
            } catch (IOException e) {
                close();
                if (!retry) {
                    throw e;
                }
                retry = false;
            }
        }
    }

    private static boolean canReplay(String action) {
        return ProtocolConstants.ACTION_CALC_GPA.equals(action)
            || ProtocolConstants.ACTION_GET_TRANSCRIPT.equals(action)
            || ProtocolConstants.ACTION_SIMULATE_TARGET.equals(action)
            || ProtocolConstants.ACTION_EXPORT_CSV.equals(action);
    }

    private Response exchange(Request request) throws IOException {
        try {
            writer.write(gson.toJson(request));
            writer.newLine();
            writer.flush();

            String responseLine = reader.readLine();
            if (responseLine == null) {
                throw new EOFException("Server da dong ket noi dot ngot.");
            }
            lastActivityNanos = System.nanoTime();
            return gson.fromJson(responseLine, Response.class);
        } catch (SocketTimeoutException e) {
            throw new IOException("Het thoi gian cho phan hoi tu Server (timeout 30s).", e);
        } catch (SocketException e) {
            throw new IOException("Mat ket noi mang toi Server: " + e.getMessage(), e);
        } catch (JsonSyntaxException e) {
            throw new IOException("Phan hoi tu Server khong dung dinh dang JSON.", e);
        }
    }

    public Response register(String studentId, String fullName, String password) throws IOException {
        JsonObject payload = new JsonObject();
        payload.addProperty("studentId", studentId);
        payload.addProperty("fullName", fullName);
        payload.addProperty("password", password);
        return sendRequest(new Request(ProtocolConstants.ACTION_REGISTER, null, payload));
    }

    public Response login(String studentId, String password) throws IOException {
        JsonObject payload = new JsonObject();
        payload.addProperty("studentId", studentId);
        payload.addProperty("password", password);

        Response resp = sendRequest(new Request(ProtocolConstants.ACTION_LOGIN, null, payload));
        if (resp != null && resp.isSuccess() && resp.getData() != null && resp.getData().isJsonObject()) {
            JsonObject data = resp.getData().getAsJsonObject();
            this.sessionToken = data.get("sessionToken").getAsString();
            this.studentId = data.get("studentId").getAsString();
            this.fullName = data.get("fullName").getAsString();
        }
        return resp;
    }

    public Response calcGpa(List<CourseDTO> courses) throws IOException {
        JsonObject payload = new JsonObject();
        payload.add("courses", gson.toJsonTree(courses));
        return sendRequest(new Request(ProtocolConstants.ACTION_CALC_GPA, sessionToken, payload));
    }

    public Response saveRecord(String semesterName, List<CourseDTO> courses) throws IOException {
        JsonObject payload = new JsonObject();
        payload.addProperty("semesterName", semesterName);
        payload.add("courses", gson.toJsonTree(courses));
        return sendRequest(new Request(ProtocolConstants.ACTION_SAVE_RECORD, sessionToken, payload));
    }

    public Response getTranscript() throws IOException {
        return sendRequest(new Request(ProtocolConstants.ACTION_GET_TRANSCRIPT, sessionToken, new JsonObject()));
    }

    public Response simulateTarget(double currentCpa, int earnedCredits,
                                   int remainingCredits, double targetCpa) throws IOException {
        JsonObject payload = new JsonObject();
        payload.addProperty("currentCpa", currentCpa);
        payload.addProperty("earnedCredits", earnedCredits);
        payload.addProperty("remainingCredits", remainingCredits);
        payload.addProperty("targetCpa", targetCpa);
        return sendRequest(new Request(ProtocolConstants.ACTION_SIMULATE_TARGET, sessionToken, payload));
    }

    public Response exportCsv() throws IOException {
        return sendRequest(new Request(ProtocolConstants.ACTION_EXPORT_CSV, sessionToken, new JsonObject()));
    }

    public GpaResultDTO parseGpaResult(Response response) {
        return gson.fromJson(response.getData(), GpaResultDTO.class);
    }

    public SemesterRecordDTO parseSemesterRecord(Response response) {
        return gson.fromJson(response.getData(), SemesterRecordDTO.class);
    }

    public TranscriptDTO parseTranscript(Response response) {
        return gson.fromJson(response.getData(), TranscriptDTO.class);
    }

    public SimulationResultDTO parseSimulationResult(Response response) {
        return gson.fromJson(response.getData(), SimulationResultDTO.class);
    }

    public String getHost() {
        return host;
    }

    public int getPort() {
        return port;
    }

    public String getSessionToken() {
        return sessionToken;
    }

    public String getStudentId() {
        return studentId;
    }

    public String getFullName() {
        return fullName;
    }

    public void clearSession() {
        this.sessionToken = null;
        this.studentId = null;
        this.fullName = null;
    }

    @Override
    public synchronized void close() {
        if (reader != null) {
            try {
                reader.close();
            } catch (IOException ignored) {
            }
            reader = null;
        }
        if (writer != null) {
            try {
                writer.close();
            } catch (IOException ignored) {
            }
            writer = null;
        }
        if (socket != null) {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
            socket = null;
        }
    }
}
