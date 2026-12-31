package com.getinfinitary.app

import android.app.Application
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class TasksBoardHeldTest : PhoneScreenFixture() {
    @Test fun tasksSaysItIsEmptyOnlyOnceTheBoardIsRead() {
        val computer = StandInComputer()
        inReach(computer, held = PhoneRequest.`board`.raw)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-search-open").assertIsDisplayed()
        compose.onNodeWithTag("tasks-empty").assertDoesNotExist()

        computer.answer(only = PhoneRequest.`board`.raw)
        until { compose.onAllNodesWithTag("tasks-empty").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("tasks-empty").assertTextEquals(PhoneMessages.`phoneTasksEmpty`())
    }
}
