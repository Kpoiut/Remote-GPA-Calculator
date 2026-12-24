package com.remotegpa;

import com.google.gson.JsonObject;
import com.remotegpa.client.NetworkClient;
import com.remotegpa.common.CourseDTO;
import com.remotegpa.common.Request;
import com.remotegpa.server.GpaServer;
import com.remotegpa.server.GpaService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class HutechTest {
    @Test void scaleAndBoundaries() {
        var g = new GpaService();
        double[] points = {0,2.9,3,3.9,4,4.7,4.8,5,5.4,5.5,6.2,6.3,6.9,7,7.7,7.8,8.4,8.5,10,4.75,7.75};
        double[] four = {0,0,.5,.5,1,1,1.5,1.5,1.5,2,2,2.5,2.5,3,3,3.5,3.5,4,4,1.5,3.5};
        String[] letters = "F F F+ F+ D D D+ D+ D+ C C C+ C+ B B B+ B+ A A D+ B+".split(" ");
        for(int i=0;i<points.length;i++){
            assertEquals(four[i],g.convertScore10To4(points[i]),"score "+points[i]);
            assertEquals(letters[i],g.convertScore10ToLetter(points[i]));
        }
        assertEquals("Kém",g.classifyGpa4(.99));
        assertEquals("Yếu",g.classifyGpa4(1));
        assertThrows(IllegalArgumentException.class,()->g.convertScore10To4(10.01));
        assertThrows(IllegalArgumentException.class,()->g.convertScore10To4(-.01));
    }
    @Test void gpaAndCpaUseDifferentDenominators(){
        var g=new GpaService();
        var result=g.calculateGpa(List.of(new CourseDTO("Đại số",3,5,false),new CourseDTO("Toán",3,3.4,false),new CourseDTO("Thể chất",2,9,true)));
        assertEquals(1,result.getGpa4());assertEquals(3,result.getEarnedCredits());
        assertEquals(6,result.getCountedCredits());
        var term=new com.remotegpa.common.SemesterRecordDTO(1,"HK1","",result.getGpa10(),result.getGpa4(),6,3,"",result.getCourses());
        assertEquals(1.5,g.buildTranscript("1","T",List.of(term)).getCpa4());
    }
    @Test void rememberedSessionSurvivesRestartAndCanBeRevoked(@TempDir Path temp) throws Exception{
        String db=temp.resolve("auth.db").toString();
        var server=new GpaServer(0,db,5);
        server.startAsync();
        String token;
        try(var c=new NetworkClient("127.0.0.1",server.getActualPort())){
            var login=new JsonObject();
            login.addProperty("studentId","2180600001");
            login.addProperty("password","123456");
            login.addProperty("remember",true);
            token=c.sendRequest(new Request("LOGIN",null,login)).getData().getAsJsonObject().get("sessionToken").getAsString();
        }finally{server.stop();}
        server=new GpaServer(0,db,5);
        server.startAsync();
        try(var c=new NetworkClient("127.0.0.1",server.getActualPort())){
            assertEquals(200,c.sendRequest(new Request("GET_TRANSCRIPT",token,null)).getCode());
            assertEquals(200,c.sendRequest(new Request("LOGOUT",token,null)).getCode());
            assertEquals(401,c.sendRequest(new Request("GET_TRANSCRIPT",token,null)).getCode());
        }finally{server.stop();}
    }
    @Test void everyHundredthMatchesPublishedIntervals() {
        int[] starts = {0,295,395,475,545,625,695,775,845};
        String[] letters = {"F","F+","D","D+","C","C+","B","B+","A"};
        GpaService g=new GpaService();
        int band=0;
        for(int n=0;n<=1000;n++){
            if(band+1<starts.length && n>=starts[band+1])band++;
            double raw=n/100.0;
            var r=g.calculateGpa(List.of(new CourseDTO("Môn",3,raw,false)));
            assertEquals(letters[band],r.getCourses().get(0).getLetterGrade(),"letter at "+raw);
            assertEquals(band*0.5,r.getGpa4(),"GPA at "+raw);
            assertEquals(((n+5)/10)/10.0,r.getGpa10(),"rounded at "+raw);
            assertEquals(n<395?0:3,r.getEarnedCredits(),"earned at "+raw);
        }
    }

    @Test void highestPassedAttemptPerCodeAndSameNameDifferentCode() {
        var g=new GpaService();
        var semesters=new java.util.ArrayList<com.remotegpa.common.SemesterRecordDTO>();
        for (String code:List.of("MAT101","MAT101","JMAT101")) {
            var c=new CourseDTO("Đại số tuyến tính",3,semesters.isEmpty()?8.3:7.7,false);
            c.setCourseCode(code);
            var r=g.calculateGpa(List.of(c));
            semesters.add(new com.remotegpa.common.SemesterRecordDTO(1,"HK","",r.getGpa10(),r.getGpa4(),3,3,"",r.getCourses()));
        }
        var t=g.buildTranscript("1","Test",semesters);
        assertEquals(6,t.getTotalCountedCredits());
        assertEquals(3.25,t.getCpa4());
        assertEquals(8.0,t.getCpa10());
        assertTrue(g.generateCsv(t).contains("JMAT101"));
    }
}
