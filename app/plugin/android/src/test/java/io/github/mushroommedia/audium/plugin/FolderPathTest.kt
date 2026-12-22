package io.github.mushroommedia.audium.plugin

import org.junit.Assert.assertEquals
import org.junit.Test

/** The folder dialog's tree URI becomes the path the scan reads, or a reason it cannot. */
class FolderPathTest {
    private fun tree(id: String) = "content://com.android.externalstorage.documents/tree/$id"

    @Test
    fun aFolderOfTheInternalStorage() {
        assertEquals(FolderPath.Result.Path("/storage/emulated/0/Music/Rock"), FolderPath.fromTreeUri(tree("primary%3AMusic%2FRock")))
    }

    @Test
    fun aFolderOfAMemoryCard() {
        assertEquals(FolderPath.Result.Path("/storage/1234-ABCD/Musik"), FolderPath.fromTreeUri(tree("1234-ABCD%3AMusik")))
    }

    @Test
    fun theRootOfAStorage() {
        assertEquals(FolderPath.Result.Path("/storage/emulated/0"), FolderPath.fromTreeUri(tree("primary%3A")))
        assertEquals(FolderPath.Result.Path("/storage/1234-ABCD"), FolderPath.fromTreeUri(tree("1234-ABCD%3A")))
    }

    @Test
    fun spacesAndSpecialCharactersStay() {
        assertEquals(FolderPath.Result.Path("/storage/emulated/0/Meine Musik/A+B"), FolderPath.fromTreeUri(tree("primary%3AMeine%20Musik%2FA%2BB")))
        assertEquals(FolderPath.Result.Path("/storage/emulated/0/Meine Musik/A+B"), FolderPath.fromTreeUri(tree("primary%3AMeine%20Musik%2FA+B")))
    }

    @Test
    fun theDocumentFormOfTheUriNamesTheSameTree() {
        val uri = tree("primary%3AMusic") + "/document/primary%3AMusic"
        assertEquals(FolderPath.Result.Path("/storage/emulated/0/Music"), FolderPath.fromTreeUri(uri))
    }

    @Test
    fun otherProvidersHaveNoPath() {
        val downloads = "content://com.android.providers.downloads.documents/tree/downloads"
        assertEquals(FolderPath.Result.Unsupported("provider"), FolderPath.fromTreeUri(downloads))
        assertEquals(FolderPath.Result.Unsupported("provider"), FolderPath.fromTreeUri("content://com.google.android.apps.docs.storage/tree/abc"))
        assertEquals(FolderPath.Result.Unsupported("provider"), FolderPath.fromTreeUri("file:///storage/emulated/0/Music"))
        assertEquals(FolderPath.Result.Unsupported("provider"), FolderPath.fromTreeUri("not a uri"))
        assertEquals(FolderPath.Result.Unsupported("provider"), FolderPath.fromTreeUri("content://com.android.externalstorage.documents/document/primary%3AMusic"))
    }

    @Test
    fun aStorageWithoutADiskPathIsRefused() {
        assertEquals(FolderPath.Result.Unsupported("volume"), FolderPath.fromTreeUri(tree("home%3ADocuments")))
        assertEquals(FolderPath.Result.Unsupported("volume"), FolderPath.fromTreeUri(tree("nocolon")))
        assertEquals(FolderPath.Result.Unsupported("volume"), FolderPath.fromTreeUri(tree("..%3Aetc")))
    }

    @Test
    fun noWayOutOfTheStorage() {
        assertEquals(FolderPath.Result.Unsupported("volume"), FolderPath.fromTreeUri(tree("primary%3AMusic%2F..%2F..")))
    }
}
