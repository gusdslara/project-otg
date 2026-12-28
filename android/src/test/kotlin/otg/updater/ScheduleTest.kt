package otg.updater

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class ScheduleTest {
    /** Quem vem de uma versão em que o serviço tinha outro nome tem a tarefa guardada pelo Android, apontando para uma classe que não existe mais. */
    @Test
    fun `a tarefa de um serviço que mudou de nome é trocada, e a de agora fica como está`() {
        val context = RuntimeEnvironment.getApplication()
        val jobs = context.getSystemService(JobScheduler::class.java)
        jobs.cancelAll()
        jobs.schedule(JobInfo.Builder(AppUpdater.JOB_ID, ComponentName(context, "nome.de.antes.UpdateJobService")).setPeriodic(3_600_000).build())
        AppUpdater.schedule(context)
        val now = jobs.allPendingJobs.single { it.id == AppUpdater.JOB_ID }
        assertEquals(ComponentName(context, UpdateJobService::class.java), now.service)
        AppUpdater.schedule(context)
        assertEquals(listOf(now.service), jobs.allPendingJobs.filter { it.id == AppUpdater.JOB_ID }.map { it.service })
    }
}
