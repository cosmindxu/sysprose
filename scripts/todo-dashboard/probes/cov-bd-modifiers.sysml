// BD: modifiers the tool keeps and saves but no check reads, each said by modifier-not-read (info).
package ProbeBdMods {
    part def W;
    part def P {
        portion part a : W;
        derived attribute d : Real;
        var attribute v : Real;
        event occurrence e;
    }
    part def all S;
}
