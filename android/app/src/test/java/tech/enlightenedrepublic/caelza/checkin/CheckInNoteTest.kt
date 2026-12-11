package tech.enlightenedrepublic.caelza.checkin

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CheckInNoteTest {
    private val line = """{"id":1765400000001,"at":1765400000001,"agent":"pip","name":"Pip","text":"I sold my first lamp!","kind":"note","held":false,"to":["app","telegram"]}"""

    @Test
    fun aLineOfTheOutboxIsANote() {
        val n = CheckInNote.parse(line)!!
        assertEquals("pip", n.agent)
        assertEquals("Pip", n.name)
        assertEquals("I sold my first lamp!", n.text)
        assertEquals(listOf("app", "telegram"), n.to)
        assertTrue(n.forPhone())
        assertEquals("Pip", n.title("Your agent"))
        assertEquals("/agent/pip", n.chatPath())
    }

    @Test
    fun notANoteIsSkipped() {
        assertNull(CheckInNote.parse("not json"))
        assertNull(CheckInNote.parse("""{"id":0,"text":"x"}"""))
        assertNull(CheckInNote.parse("""{"id":5,"text":"  "}"""))
        assertEquals(1, CheckInNote.parseAll("broken\n$line\n\n").size)
    }

    @Test
    fun onlyWhatWentToTheAppAndIsNotHeldReachesThePhone() {
        val n = CheckInNote.parse(line)!!
        assertFalse(n.copy(held = true).forPhone())
        assertFalse(n.copy(to = listOf("telegram")).forPhone())
        assertEquals("Pip's day", n.copy(kind = "digest").title("Your agent"))
        assertEquals("Your agent", n.copy(name = "", agent = "").title("Your agent"))
    }

    @Test
    fun eachNewNoteIsToldOnceOldestFirst() {
        val a = CheckInNote.parse(line)!!
        val b = a.copy(id = a.id + 1, text = "Rook is my friend now")
        val held = a.copy(id = a.id + 2, held = true)
        assertEquals(listOf(a, b), CheckInNote.newFor(listOf(b, held, a), 0))
        assertEquals(listOf(b), CheckInNote.newFor(listOf(a, b, held), a.id))
        assertTrue(CheckInNote.newFor(listOf(a, b), b.id).isEmpty())
    }

    @Test
    fun theChatPathCarriesOnlyASafeAlias() {
        assertEquals("/agent/my-agent_2", CheckInNote.chatPathFor("my-agent_2"))
        assertNull(CheckInNote.chatPathFor("../config"))
        assertNull(CheckInNote.chatPathFor("a/b"))
        assertNull(CheckInNote.chatPathFor(""))
        assertNull(CheckInNote.chatPathFor(".."))
    }
}
