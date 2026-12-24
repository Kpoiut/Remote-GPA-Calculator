package com.remotegpa.server;

import com.remotegpa.common.CourseDTO;
import com.remotegpa.common.GpaResultDTO;
import com.remotegpa.common.SemesterRecordDTO;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.List;

/**
 * Isolated DAO layer managing SQLite persistence (easily adaptable to MySQL).
 * Auto-creates schema and seeds sample student (2180600001 / 123456) with 2 semesters on first run.
 */
public class DatabaseManager {

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private final String jdbcUrl;
    private final GpaService gpaService;
    private final Object writeLock = new Object();

    public DatabaseManager(String dbFilePath, GpaService gpaService) {
        this.jdbcUrl = "jdbc:sqlite:" + dbFilePath;
        this.gpaService = gpaService;
        initializeSchemaAndSeedData();
    }

    private Connection openConnection() throws SQLException {
        Connection conn = DriverManager.getConnection(jdbcUrl);
        try (Statement st = conn.createStatement()) {
            st.execute("PRAGMA foreign_keys = ON;");
            st.execute("PRAGMA busy_timeout = 5000;");
        }
        return conn;
    }

    private void initializeSchemaAndSeedData() {
        synchronized (writeLock) {
            try (Connection conn = openConnection(); Statement st = conn.createStatement()) {
                st.execute("PRAGMA journal_mode = WAL;");

                st.execute("""
                    CREATE TABLE IF NOT EXISTS students (
                        student_id TEXT PRIMARY KEY,
                        full_name TEXT NOT NULL,
                        password_hash TEXT NOT NULL,
                        salt TEXT NOT NULL,
                        created_at TEXT DEFAULT CURRENT_TIMESTAMP
                    );
                """);

                st.execute("""
                    CREATE TABLE IF NOT EXISTS semesters (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        student_id TEXT NOT NULL,
                        semester_name TEXT NOT NULL,
                        gpa10 REAL NOT NULL,
                        gpa4 REAL NOT NULL,
                        counted_credits INTEGER NOT NULL,
                        earned_credits INTEGER NOT NULL,
                        classification TEXT NOT NULL,
                        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (student_id) REFERENCES students(student_id) ON DELETE CASCADE
                    );
                """);

                st.execute("""
                    CREATE TABLE IF NOT EXISTS courses (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        semester_id INTEGER NOT NULL,
                        course_name TEXT NOT NULL,
                        credits INTEGER NOT NULL,
                        score10 REAL NOT NULL,
                        score4 REAL NOT NULL,
                        letter_grade TEXT NOT NULL,
                        excluded INTEGER NOT NULL DEFAULT 0,
                        FOREIGN KEY (semester_id) REFERENCES semesters(id) ON DELETE CASCADE
                    );
                """);

                // Existing grade records keep their original input. Recompute derived values on read.
                boolean hasCode = false;
                try (ResultSet fields = st.executeQuery("PRAGMA table_info(courses)")) {
                    while (fields.next()) if ("course_code".equals(fields.getString("name"))) hasCode = true;
                }
                if (!hasCode) st.executeUpdate("ALTER TABLE courses ADD COLUMN course_code TEXT");
                st.executeUpdate("""
                    CREATE TABLE IF NOT EXISTS sessions (
                        token_hash TEXT PRIMARY KEY,
                        student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
                        expires_ms INTEGER NOT NULL
                    )
                    """);
                st.executeUpdate("CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_ms)");
                st.executeUpdate("""
                    CREATE TABLE IF NOT EXISTS course_drafts (
                        student_id TEXT PRIMARY KEY REFERENCES students(student_id) ON DELETE CASCADE,
                        rows_json TEXT NOT NULL,
                        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                    )
                    """);
                ServerLogger.info("SQLite database initialized at " + jdbcUrl);
            } catch (SQLException e) {
                throw new RuntimeException("Khong the khoi tao CSDL SQLite: " + e.getMessage(), e);
            }

            seedSampleDataIfAbsent();
        }
    }

    private static String sessionHash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public String issueSession(String studentId, boolean remember) throws SQLException {
        String token = UUID.randomUUID().toString();
        long now = System.currentTimeMillis();
        synchronized (writeLock) {
            try (Connection conn = openConnection();
                 PreparedStatement prune = conn.prepareStatement("DELETE FROM sessions WHERE expires_ms <= ?");
                 PreparedStatement add = conn.prepareStatement("INSERT INTO sessions VALUES (?, ?, ?)")) {
                prune.setLong(1, now);
                prune.executeUpdate();
                add.setString(1, sessionHash(token));
                add.setString(2, studentId);
                add.setLong(3, now + (remember ? TimeUnit.DAYS.toMillis(7) : TimeUnit.HOURS.toMillis(24)));
                add.executeUpdate();
            }
        }
        return token;
    }

    public String sessionStudent(String token) throws SQLException {
        if (token == null || token.length() != 36) return null;
        try (Connection conn = openConnection();
             PreparedStatement query = conn.prepareStatement(
                     "SELECT student_id FROM sessions WHERE token_hash = ? AND expires_ms > ?")) {
            query.setString(1, sessionHash(token));
            query.setLong(2, System.currentTimeMillis());
            try (ResultSet rows = query.executeQuery()) {
                return rows.next() ? rows.getString(1) : null;
            }
        }
    }

    public void logout(String token) throws SQLException {
        if (token == null) return;
        try (Connection conn = openConnection();
             PreparedStatement erase = conn.prepareStatement("DELETE FROM sessions WHERE token_hash = ?")) {
            erase.setString(1, sessionHash(token));
            erase.executeUpdate();
        }
    }

    public String loadDraft(String studentId) throws SQLException {
        try (Connection conn = openConnection();
             PreparedStatement query = conn.prepareStatement("SELECT rows_json FROM course_drafts WHERE student_id=?")) {
            query.setString(1, studentId);
            try (ResultSet r = query.executeQuery()) { return r.next() ? r.getString(1) : "[]"; }
        }
    }

    public void saveDraft(String studentId, String rows) throws SQLException {
        synchronized (writeLock) {
            try (Connection conn = openConnection()) {
                if (rows.equals("[]")) {
                    clearDraft(conn, studentId);
                    return;
                }
                try (PreparedStatement save = conn.prepareStatement("""
                    INSERT INTO course_drafts (student_id,rows_json) VALUES (?,?)
                    ON CONFLICT(student_id) DO UPDATE SET rows_json=excluded.rows_json,updated_at=CURRENT_TIMESTAMP
                    """)) {
                    save.setString(1, studentId);
                    save.setString(2, rows);
                    save.executeUpdate();
                }
            }
        }
    }

    private void clearDraft(Connection conn, String studentId) throws SQLException {
        try (PreparedStatement erase = conn.prepareStatement("DELETE FROM course_drafts WHERE student_id=?")) {
            erase.setString(1, studentId);
            erase.executeUpdate();
        }
    }

    private void seedSampleDataIfAbsent() {
        try {
            if (studentExists("2180600001")) {
                return;
            }
            registerStudent("2180600001", "Nguyễn Thành Danh", "123456");

            List<CourseDTO> hk1 = List.of(
                new CourseDTO("Lập trình Java", 3, 8.8, false),
                new CourseDTO("Cấu trúc dữ liệu và Giải thuật", 3, 7.8, false),
                new CourseDTO("Cơ sở dữ liệu", 3, 8.2, false),
                new CourseDTO("Giáo dục thể chất 1", 2, 8.0, true)
            );
            saveSemesterRecord("2180600001", "HK1 2024-2025", gpaService.calculateGpa(hk1));

            List<CourseDTO> hk2 = List.of(
                new CourseDTO("Lập trình mạng máy tính", 3, 9.0, false),
                new CourseDTO("Hệ điều hành", 3, 7.2, false),
                new CourseDTO("Mạng máy tính", 3, 8.5, false),
                new CourseDTO("Giáo dục quốc phòng", 3, 7.5, true)
            );
            saveSemesterRecord("2180600001", "HK2 2024-2025", gpaService.calculateGpa(hk2));

            ServerLogger.info("Seeded demo student with two semesters.");
        } catch (SQLException e) {
            ServerLogger.error("Failed to seed sample data", e);
        }
    }

    public boolean studentExists(String studentId) throws SQLException {
        String sql = "SELECT 1 FROM students WHERE student_id = ?";
        try (Connection conn = openConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, studentId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        }
    }

    public boolean registerStudent(String studentId, String fullName, String rawPassword) throws SQLException {
        synchronized (writeLock) {
            if (studentExists(studentId)) {
                return false;
            }
            String salt = generateSalt();
            String hash = hashPassword(rawPassword, salt);

            String sql = "INSERT INTO students (student_id, full_name, password_hash, salt) VALUES (?, ?, ?, ?)";
            try (Connection conn = openConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
                ps.setString(1, studentId);
                ps.setString(2, fullName);
                ps.setString(3, hash);
                ps.setString(4, salt);
                ps.executeUpdate();
                return true;
            }
        }
    }

    /**
     * Authenticates a student and returns their full name if valid, or null if invalid.
     */
    public String authenticateStudent(String studentId, String rawPassword) throws SQLException {
        String sql = "SELECT full_name, password_hash, salt FROM students WHERE student_id = ?";
        try (Connection conn = openConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, studentId);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return null;
                }
                String fullName = rs.getString("full_name");
                String storedHash = rs.getString("password_hash");
                String salt = rs.getString("salt");
                String computedHash = hashPassword(rawPassword, salt);
                return MessageDigest.isEqual(
                    storedHash.getBytes(StandardCharsets.UTF_8),
                    computedHash.getBytes(StandardCharsets.UTF_8)
                ) ? fullName : null;
            }
        }
    }

    public String getStudentFullName(String studentId) throws SQLException {
        String sql = "SELECT full_name FROM students WHERE student_id = ?";
        try (Connection conn = openConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, studentId);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? rs.getString("full_name") : "";
            }
        }
    }

    public SemesterRecordDTO saveSemesterRecord(String studentId, String semesterName, GpaResultDTO result) throws SQLException {
        synchronized (writeLock) {
            String insertSemesterSql = """
                INSERT INTO semesters (student_id, semester_name, gpa10, gpa4, counted_credits, earned_credits, classification)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """;
            String insertCourseSql = """
                INSERT INTO courses (semester_id, course_name, credits, score10, score4, letter_grade, excluded, course_code)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """;

            try (Connection conn = openConnection()) {
                conn.setAutoCommit(false);
                try {
                    int semesterId;
                    try (PreparedStatement ps = conn.prepareStatement(insertSemesterSql, Statement.RETURN_GENERATED_KEYS)) {
                        ps.setString(1, studentId);
                        ps.setString(2, semesterName);
                        ps.setDouble(3, result.getGpa10());
                        ps.setDouble(4, result.getGpa4());
                        ps.setInt(5, result.getCountedCredits());
                        ps.setInt(6, result.getEarnedCredits());
                        ps.setString(7, result.getClassification());
                        ps.executeUpdate();
                        try (ResultSet keys = ps.getGeneratedKeys()) {
                            if (!keys.next()) {
                                throw new SQLException("Khong lay duoc ID hoc ky vua luu.");
                            }
                            semesterId = keys.getInt(1);
                        }
                    }

                    try (PreparedStatement psCourse = conn.prepareStatement(insertCourseSql)) {
                        for (CourseDTO c : result.getCourses()) {
                            psCourse.setInt(1, semesterId);
                            psCourse.setString(2, c.getCourseName());
                            psCourse.setInt(3, c.getCredits());
                            psCourse.setDouble(4, c.getScore10());
                            psCourse.setDouble(5, c.getScore4());
                            psCourse.setString(6, c.getLetterGrade());
                            psCourse.setInt(7, c.isExcluded() ? 1 : 0);
                            psCourse.setString(8, c.getCourseCode());
                            psCourse.addBatch();
                        }
                        psCourse.executeBatch();
                    }

                    clearDraft(conn, studentId);
                    conn.commit();

                    String createdAt = "";
                    try (PreparedStatement psDate = conn.prepareStatement("SELECT created_at FROM semesters WHERE id = ?")) {
                        psDate.setInt(1, semesterId);
                        try (ResultSet rs = psDate.executeQuery()) {
                            if (rs.next()) {
                                createdAt = rs.getString("created_at");
                            }
                        }
                    }

                    return new SemesterRecordDTO(
                        semesterId, semesterName, createdAt,
                        result.getGpa10(), result.getGpa4(),
                        result.getCountedCredits(), result.getEarnedCredits(),
                        result.getClassification(), result.getCourses()
                    );
                } catch (SQLException e) {
                    conn.rollback();
                    throw e;
                } finally {
                    conn.setAutoCommit(true);
                }
            }
        }
    }

    public List<SemesterRecordDTO> getStudentSemesters(String studentId) throws SQLException {
        String semSql = """
            SELECT id, semester_name, gpa10, gpa4, counted_credits, earned_credits, classification, created_at
            FROM semesters
            WHERE student_id = ?
            ORDER BY id ASC
        """;
        String courseSql = """
            SELECT course_name, credits, score10, excluded, course_code
            FROM courses
            WHERE semester_id = ?
            ORDER BY id ASC
        """;

        List<SemesterRecordDTO> semesters = new ArrayList<>();
        try (Connection conn = openConnection();
             PreparedStatement psSem = conn.prepareStatement(semSql);
             PreparedStatement psCourse = conn.prepareStatement(courseSql)) {

            psSem.setString(1, studentId);
            try (ResultSet rsSem = psSem.executeQuery()) {
                while (rsSem.next()) {
                    int semId = rsSem.getInt("id");
                    List<CourseDTO> courses = new ArrayList<>();
                    psCourse.setInt(1, semId);
                    try (ResultSet rsC = psCourse.executeQuery()) {
                        while (rsC.next()) {
                            CourseDTO course = new CourseDTO(rsC.getString("course_name"), rsC.getInt("credits"),
                                    rsC.getDouble("score10"), rsC.getInt("excluded") == 1);
                            course.setCourseCode(rsC.getString("course_code"));
                            courses.add(course);
                        }
                    }

                    GpaResultDTO current = gpaService.recalculateStored(courses);
                    semesters.add(new SemesterRecordDTO(
                        semId,
                        rsSem.getString("semester_name"),
                        rsSem.getString("created_at"),
                        current.getGpa10(), current.getGpa4(),
                        current.getCountedCredits(), current.getEarnedCredits(),
                        current.getClassification(), current.getCourses()
                    ));
                }
            }
        }
        return semesters;
    }

    private String generateSalt() {
        byte[] bytes = new byte[16];
        SECURE_RANDOM.nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }

    private String hashPassword(String rawPassword, String salt) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashed = digest.digest((salt + rawPassword).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : hashed) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 algorithm unavailable", e);
        }
    }
}
