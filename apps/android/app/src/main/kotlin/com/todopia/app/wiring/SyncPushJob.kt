package com.todopia.app.wiring

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import com.todopia.app.graph
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * Pushes what was changed while the app was not on screen (a widget's checkbox, a notification's Complete, the
 * lock-screen capture) before the system freezes the process (spec §5.2): a one-shot job with a network
 * constraint that keeps the session connected until its outbox is empty, or [LIMIT_MS] passes.
 */
class SyncPushJob : JobService() {
    private var work: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val graph = applicationContext.graph
        work = graph.mainScope.launch {
            try {
                val session = graph.session.value
                if (session != null) {
                    session.awaitHydrated()
                    session.engine.start()
                    session.engine.awaitIdle(LIMIT_MS.milliseconds)
                }
            } finally {
                // Also after a failure (reported by the graph's scope): the job never holds its wake lock to the timeout.
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        work?.cancel()
        // Still pending: run again later.
        return applicationContext.graph.session.value?.engine?.pending?.value?.let { it > 0 } ?: false
    }

    companion object {
        private const val JOB_ID = 4201
        private const val LIMIT_MS = 25_000L

        fun schedule(context: Context) {
            val scheduler = context.getSystemService(JobScheduler::class.java) ?: return
            if (scheduler.getPendingJob(JOB_ID) != null) return
            val job = JobInfo.Builder(JOB_ID, ComponentName(context, SyncPushJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setOverrideDeadline(OVERRIDE_DEADLINE_MS)
                .build()
            scheduler.schedule(job)
        }

        private const val OVERRIDE_DEADLINE_MS = 60_000L
    }
}
