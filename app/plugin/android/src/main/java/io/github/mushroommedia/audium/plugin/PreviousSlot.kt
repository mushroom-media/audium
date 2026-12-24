package io.github.mushroommedia.audium.plugin

/**
 * The one track the service keeps before the current one. Its "previous" (Bluetooth button,
 * notification) goes back inside the service: with no track before the current one it can only
 * restart that one. The app says which track belongs there; this works out what to change.
 */
object PreviousSlot {
    enum class Slot { NONE, KEEP, INSERT, REPLACE }

    /** `drop` items from the head of the list go; `slot` says what happens right before the current one. */
    data class Edit(val drop: Int, val slot: Slot)

    /** `before`: the media ids before the current item, in order. `wanted`: the id that belongs
     * right before it, or null for none (the start of the queue). */
    fun plan(before: List<String>, wanted: String?): Edit = when {
        wanted == null -> Edit(before.size, Slot.NONE)
        before.isEmpty() -> Edit(0, Slot.INSERT)
        before.last() == wanted -> Edit(before.size - 1, Slot.KEEP)
        else -> Edit(before.size - 1, Slot.REPLACE)
    }
}
