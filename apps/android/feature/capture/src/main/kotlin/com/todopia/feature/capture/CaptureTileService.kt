package com.todopia.feature.capture

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Context
import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.core.content.ContextCompat

/**
 * The "New task" Quick Settings tile: one swipe from the lock screen. A click opens the capture window and collapses
 * the shade; the window shows over the lock screen, so the tile asks for no unlock.
 */
class CaptureTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            state = Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        open()
    }

    @SuppressLint("StartActivityAndCollapseDeprecated") // The Intent overload is the only one before API 34.
    @Suppress("DEPRECATION")
    private fun open() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(CaptureIntents.pending(this, REQUEST_CODE))
        } else {
            startActivityAndCollapse(CaptureIntents.open(this))
        }
    }

    private companion object {
        const val REQUEST_CODE = 1
    }
}

/** How a request to add the tile ended. */
enum class TileRequest { ADDED, ALREADY_THERE, NOT_ADDED }

/** Offering the tile to the user (Settings in the app). */
object CaptureTiles {
    /**
     * Asks the system to add the tile to Quick Settings (API 33+, a system dialog). Returns false when the platform
     * cannot ask (below API 33, or no status bar service); [onResult] then never runs. Otherwise [onResult] gets the
     * outcome. Some systems (Xiaomi's HyperOS) answer nothing at all when they show no dialog: the caller times out.
     */
    fun requestAdd(context: Context, onResult: (TileRequest) -> Unit = {}): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
        val manager = context.getSystemService(StatusBarManager::class.java) ?: return false
        manager.requestAddTileService(
            ComponentName(context, CaptureTileService::class.java),
            context.getString(R.string.tile_label),
            Icon.createWithResource(context, R.drawable.ic_capture_tile),
            ContextCompat.getMainExecutor(context)
        ) { result ->
            onResult(
                when (result) {
                    StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED -> TileRequest.ADDED
                    StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED -> TileRequest.ALREADY_THERE
                    else -> TileRequest.NOT_ADDED
                }
            )
        }
        return true
    }
}
