package io.github.mushroommedia.audium.plugin

import io.github.mushroommedia.audium.plugin.PreviousSlot.Edit
import io.github.mushroommedia.audium.plugin.PreviousSlot.Slot
import org.junit.Assert.assertEquals
import org.junit.Test

class PreviousSlotTest {
    @Test
    fun aServiceThatStandsOnItsFirstTrackGetsTheOneBeforeIt() {
        // After one step back: without this, the next "previous" can only restart the track.
        assertEquals(Edit(0, Slot.INSERT), PreviousSlot.plan(emptyList(), "51"))
    }

    @Test
    fun theRightTrackBeforeStaysAndOlderOnesGo() {
        assertEquals(Edit(0, Slot.KEEP), PreviousSlot.plan(listOf("51"), "51"))
        assertEquals(Edit(2, Slot.KEEP), PreviousSlot.plan(listOf("1", "2", "51"), "51"))
    }

    @Test
    fun aWrongTrackBeforeIsReplaced() {
        // The queue changed (shuffle, a track played next): the one before is another now.
        assertEquals(Edit(0, Slot.REPLACE), PreviousSlot.plan(listOf("7"), "51"))
        assertEquals(Edit(1, Slot.REPLACE), PreviousSlot.plan(listOf("6", "7"), "51"))
    }

    @Test
    fun atTheStartOfTheQueueNothingStaysBefore() {
        assertEquals(Edit(0, Slot.NONE), PreviousSlot.plan(emptyList(), null))
        assertEquals(Edit(2, Slot.NONE), PreviousSlot.plan(listOf("1", "2"), null))
    }
}
