// VAR: an enumeration usage written `variation` (§7.6.1: variation applies to anything except enumeration, §7.8.2).
package ProbeVarEnumUsage {
    enum def Color { enum red; enum green; }
    part def Car { variation enum paint : Color { variant enum red; variant enum green; } }
}
