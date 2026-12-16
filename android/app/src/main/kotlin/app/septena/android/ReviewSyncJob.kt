package app.septena.android

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Android chooses the wake time. Use the same serialized sync and cursor as the foreground. */
class ReviewSyncJob : JobService() {
    private var running: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val graph = (application as SeptenaAndroidApp).graph
        if (!graph.credentials.signedIn.value || !graph.reminders.notificationsEnabled()) return false
        running = CoroutineScope(Dispatchers.Main).launch {
            graph.sync.syncAndWait()
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running?.cancel()
        return false
    }

    companion object {
        private const val ID = 7312

        fun configure(context: Context, signedIn: Boolean) {
            val scheduler = context.getSystemService(JobScheduler::class.java)
            if (!signedIn) scheduler.cancel(ID)
            else if (scheduler.getPendingJob(ID) == null) {
                scheduler.schedule(JobInfo.Builder(ID, ComponentName(context, ReviewSyncJob::class.java))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPersisted(true)
                    .setPeriodic(JobInfo.getMinPeriodMillis())
                    .build())
            }
        }
    }
}
