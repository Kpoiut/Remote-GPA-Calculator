package com.remotegpa;

import com.google.gson.JsonParser;
import com.remotegpa.client.NetworkClient;
import com.remotegpa.common.CourseDTO;
import com.remotegpa.common.SemesterRecordDTO;
import com.remotegpa.server.GpaServer;
import com.remotegpa.server.GpaService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class CourseIdentityTest {
    private final GpaService service = new GpaService();

    private CourseDTO course(String name, String code) {
        var c = new CourseDTO(name, 3, 8.3, false);
        c.setCourseCode(code);
        return c;
    }

    private void duplicate(CourseDTO a, CourseDTO b) {
        var error = assertThrows(IllegalArgumentException.class, () -> service.calculateGpa(List.of(a, b)));
        assertTrue(error.getMessage().contains("dòng 1 và 2"), error.getMessage());
    }

    @Test void typedCodeAndFreeTextMatchCatalog() {
        for (String name : List.of("mat-101", "MAT 101 / nhóm 03", "xx [MAT101] !!!",
                "ĐẠI SỐ TUYẾN TÍNH", "dai.so--tuyen tinh", "đstt", "Dai so tuyenn tinh")) {
            duplicate(course("Tên tùy ý", "MAT101"), course(name, null));
        }
        duplicate(course("csdl", null), course("COS135", null));
        duplicate(course("Cấu trúc dữ liệu và giải thuật", null), course("CTDL & GT", null));
        duplicate(course("Tên khác", "mat101"), course("???", "MAT101"));
    }

    @Test void customNamesPreserveMeaningAndRejectRepeats() {
        duplicate(course("   Đồ_án...thử  ", null), course("do an THU", null));
        duplicate(course("🔥 !!!", null), course("🔥 !!!", null));
        duplicate(course("Môn tự do", null), new CourseDTO("mon tu do", 1, 0, true));
        var result = service.calculateGpa(List.of(course("C++", null), course("C#", null),
                course("Anh ngữ 1", null), course("Anh ngữ 2", null),
                course("Đại số tuyến tính", "MAT101"), course("Đại số tuyến tính", "JMAT101"),
                course("Lập trình mạng", null), course("Lập trình mạng máy tính", null)));
        assertEquals(8, result.getCourses().size());
    }

    private SemesterRecordDTO term(int n, CourseDTO course) {
        return new SemesterRecordDTO(n, "HK" + n, "", 0, 0, 3, 3, "", service.calculateGpa(List.of(course)).getCourses());
    }

    @Test void retakeUsesBestPassedAttemptAndRetainsBothRecords() {
        var low = new CourseDTO("dai so tuyen tinh", 3, 6.5, false);
        var high = course("Môn tự đặt tên", "MAT101");
        for (var order : List.of(List.of(term(1, low), term(2, high)), List.of(term(1, high), term(2, low)))) {
            var t = service.buildTranscript("test", "Test", order);
            assertEquals(2, t.getSemesters().size());
            assertEquals(3, t.getTotalCountedCredits());
            assertEquals(3.5, t.getCpa4());
        }
    }

    @Test void legacyTranscriptCanStillBeRead() {
        var old = course("MAT101 COS135", null);
        old.setScore4(3.5);
        assertThrows(IllegalArgumentException.class, () -> service.calculateGpa(List.of(old)));
        var saved = new SemesterRecordDTO(1, "HK1", "", 8.3, 3.5, 3, 3, "", List.of(old, old));
        var t = service.buildTranscript("test", "Test", List.of(saved));
        assertEquals(3, t.getTotalCountedCredits());
        assertEquals(2, t.getSemesters().get(0).getCourses().size());
    }

    @Test void allSuggestedTermsHaveUniqueCourseCodes() throws Exception {
        try (var stream = getClass().getResourceAsStream("/catalog.json")) {
            assertNotNull(stream);
            var data = JsonParser.parseReader(new InputStreamReader(stream, StandardCharsets.UTF_8)).getAsJsonObject();
            var catalog = data.getAsJsonObject("courses");
            assertTrue(catalog.size() >= 3227);
            int tested = 0;
            for (var program : data.getAsJsonArray("programs")) {
                for (var term : program.getAsJsonObject().getAsJsonArray("terms")) {
                    var rows = new ArrayList<CourseDTO>();
                    for (var item : term.getAsJsonArray()) {
                        String code = item.getAsString();
                        var entry = catalog.getAsJsonArray(code);
                        var row = course(entry.get(0).getAsString(), code);
                        row.setCredits(entry.get(1).isJsonNull() ? 0 : entry.get(1).getAsInt());
                        row.setExcluded(entry.get(2).getAsBoolean());
                        rows.add(row);
                    }
                    assertEquals(rows.size(), service.calculateGpa(rows).getCourses().size());
                    tested++;
                }
            }
            assertTrue(tested >= 1322);
        }
    }

    @Test void tcpRejectsDuplicateBeforeSaving(@TempDir Path temp) throws Exception {
        var server = new GpaServer(0, temp.resolve("test.db").toString(), 2);
        server.startAsync();
        try (var client = new NetworkClient("127.0.0.1", server.getActualPort())) {
            assertTrue(client.register("test-dupes", "Test", "abc123").isSuccess());
            assertTrue(client.login("test-dupes", "abc123").isSuccess());
            var rows = List.of(course("MAT101", null), course("đstt", null));
            assertEquals(400, client.calcGpa(rows).getCode());
            assertEquals(400, client.saveRecord("HK1", rows).getCode());
            assertTrue(client.parseTranscript(client.getTranscript()).getSemesters().isEmpty());
            assertTrue(client.saveRecord("HK1", rows.subList(0, 1)).isSuccess());
        } finally {
            server.stop();
        }
    }
}
