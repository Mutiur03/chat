// In this package, because the connections of the call library are only visible from inside it.
package com.cloudflare.realtimekit.WebRTCModule

import android.util.SparseArray
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import realtimekit.org.webrtc.FrameCryptor
import realtimekit.org.webrtc.FrameCryptorAlgorithm
import realtimekit.org.webrtc.FrameCryptorFactory
import realtimekit.org.webrtc.FrameCryptorKeyProvider

/**
 * Puts WebRTC's own frame encryption between the camera or microphone and the network. public/call-worker.js
 * is the browser's version of the same format. Everything that goes wrong here throws, so the call fails
 * instead of going on without encryption.
 */
class CallCryptoModule : Module() {
  private var keys: FrameCryptorKeyProvider? = null
  private val cryptors = mutableListOf<FrameCryptor>()

  override fun definition() = ModuleDefinition {
    Name("CallCrypto")

    // From here on, nothing passes this sender or receiver unless `id` has a key.
    Function("guard") { id: String, connection: Int, pipe: String, sending: Boolean ->
      onCallThread {
        val webrtc = (appContext.reactContext as? ReactContext)?.getNativeModule(WebRTCModule::class.java)
          ?: error("Calls are not ready")
        val peer = connections(webrtc).get(connection)?.peerConnection ?: error("No such connection")
        val algorithm = FrameCryptorAlgorithm.AES_GCM
        val cryptor = if (sending) {
          val sender = peer.senders.first { it.id() == pipe }
          FrameCryptorFactory.createFrameCryptorForRtpSender(webrtc.mFactory, sender, id, algorithm, keys())
        } else {
          val receiver = peer.receivers.first { it.id() == pipe }
          FrameCryptorFactory.createFrameCryptorForRtpReceiver(webrtc.mFactory, receiver, id, algorithm, keys())
        }
        cryptors.add(cryptor)
        cryptor.setEnabled(true)
      }
    }

    Function("setKey") { id: String, key: String ->
      onCallThread { check(keys().setKey(id, 0, key.toByteArray())) { "The key was refused" } }
    }

    Function("release") { onCallThread(::release) }

    OnDestroy { onCallThread(::release) }
  }

  private fun keys() = keys ?: FrameCryptorFactory.createFrameCryptorKeyProvider(
    false, // each sender has a key of its own
    "chat-call-frames".toByteArray(),
    0, // no other key is tried when one does not fit
    ByteArray(0), // no mark that lets a frame through unencrypted
    -1, // keep trying after frames that do not open
    1,
    true, // drop frames while there is no key
  ).also { keys = it }

  private fun release() {
    cryptors.forEach { it.dispose() }
    cryptors.clear()
    keys?.dispose()
    keys = null
  }

  @Suppress("UNCHECKED_CAST")
  private fun connections(webrtc: WebRTCModule) =
    WebRTCModule::class.java.getDeclaredField("mPeerConnectionObservers").apply { isAccessible = true }.get(webrtc)
      as SparseArray<PeerConnectionObserver>

  /** The call library does all its work on one thread; waiting for it keeps the order of things. */
  private fun <T> onCallThread(work: () -> T): T = try {
    ThreadUtils.submitToExecutor(Callable { work() }).get()
  } catch (e: ExecutionException) {
    throw e.cause ?: e
  }
}
